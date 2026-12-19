<?php
// Core competition engine, Forminator participant upsert, random team generator,
// multi-round lifecycle, progressive captcha issuing, and strict 1-device session lock.

require_once __DIR__ . '/bootstrap.php';
require_once __DIR__ . '/captcha.php';

const STUDENT_ID_RE = '/^[A-Za-z0-9-]{3,32}$/';

function get_settings(): array {
    $rows = db()->query('SELECT `key`, `value` FROM settings')->fetchAll();
    $map = [];
    foreach ($rows as $row) {
        $map[$row['key']] = $row['value'];
    }
    return [
        'default_team_size' => max(1, min(15, (int) ($map['default_team_size'] ?? 3))),
        'team_prefix'       => (string) ($map['team_prefix'] ?? 'CCP-'),
    ];
}

function update_settings(array $body): array {
    $pdo = db();
    $stmt = $pdo->prepare('INSERT INTO settings (`key`, `value`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)');
    if (isset($body['default_team_size'])) {
        $sz = (int) $body['default_team_size'];
        if ($sz < 1 || $sz > 15) throw new AppException('Default team size must be between 1 and 15.');
        $stmt->execute(['default_team_size', (string) $sz]);
    }
    if (isset($body['team_prefix'])) {
        $pref = preg_replace('/[^A-Za-z0-9_-]/', '', trim((string) $body['team_prefix']));
        if ($pref === '') $pref = 'CCP-';
        $stmt->execute(['team_prefix', substr($pref, 0, 12)]);
    }
    return get_settings();
}

function format_round_row(array $r, ?int $teamCount = null): array {
    $out = [
        'no'             => (int) $r['no'],
        'name'           => $r['name'],
        'difficulty'     => $r['difficulty'],
        'progressive'        => (bool) $r['progressive'],
        'captcha_mode'       => $r['captcha_mode'] ?? 'mixed',
        'stages_per_captcha' => max(1, (int) ($r['stages_per_captcha'] ?? 1)),
        'duration_min'       => (int) $r['duration_min'],
        'target'         => (int) $r['target'],
        'max_teams'      => (int) $r['max_teams'],
        'skip_penalty_s' => (int) $r['skip_penalty_s'],
        'max_wrong'      => (int) $r['max_wrong'],
        'lockout_s'      => (int) $r['lockout_s'],
        'qualify_top'    => (int) $r['qualify_top'],
        'status'         => $r['status'],
        'started_at'     => $r['started_at'] !== null ? (int) $r['started_at'] : null,
        'ends_at'        => $r['ends_at'] !== null ? (int) $r['ends_at'] : null,
        'ended_at'       => $r['ended_at'] !== null ? (int) $r['ended_at'] : null,
    ];
    if ($teamCount !== null) {
        $out['teams'] = $teamCount;
    }
    return $out;
}

// Drops heavy image payloads of finished captchas (answers + dup_key stay for uniqueness/audit).
function purge_captcha_payloads(string $whereSql, array $params): void {
    db()->prepare("UPDATE captchas SET image_data = '', meta_json = NULL WHERE image_data <> '' AND {$whereSql}")->execute($params);
}

function tick_rounds(): void {
    $pdo = db();
    $t = now_ms();
    $expired = $pdo->prepare("SELECT no, ends_at FROM rounds WHERE status = 'live' AND ends_at <= ?");
    $expired->execute([$t]);
    $rows = $expired->fetchAll();
    if (!$rows) return;

    foreach ($rows as $r) {
        $pdo->beginTransaction();
        try {
            $lock = $pdo->prepare("SELECT no, status, ends_at FROM rounds WHERE no = ? FOR UPDATE");
            $lock->execute([(int) $r['no']]);
            $cur = $lock->fetch();
            if ($cur && $cur['status'] === 'live' && (int) $cur['ends_at'] <= $t) {
                $endAt = (int) $cur['ends_at'];
                $pdo->prepare("UPDATE rounds SET status = 'ended', ended_at = ? WHERE no = ?")->execute([$endAt, (int) $r['no']]);
                $pdo->prepare("UPDATE captchas SET status = 'void', resolved_at = ? WHERE round_no = ? AND status = 'active'")->execute([$endAt, (int) $r['no']]);
                purge_captcha_payloads('round_no = ?', [(int) $r['no']]);
            }
            $pdo->commit();
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }
}

function get_round(int $no): array {
    $stmt = db()->prepare('SELECT * FROM rounds WHERE no = ?');
    $stmt->execute([$no]);
    $r = $stmt->fetch();
    if (!$r) throw new AppException('Round not found.', 404);
    return format_round_row($r);
}

function any_round_live(): bool {
    return (bool) db()->query("SELECT 1 FROM rounds WHERE status = 'live' LIMIT 1")->fetchColumn();
}

function list_rounds_with_counts(): array {
    $counts = [];
    foreach (db()->query('SELECT round_no, COUNT(*) AS cnt FROM round_teams GROUP BY round_no') as $row) {
        $counts[(int) $row['round_no']] = (int) $row['cnt'];
    }
    $out = [];
    foreach (db()->query('SELECT * FROM rounds ORDER BY no ASC') as $r) {
        $out[] = format_round_row($r, $counts[(int) $r['no']] ?? 0);
    }
    return $out;
}

function create_round(array $cfg = []): array {
    $pdo = db();
    $maxNo = (int) $pdo->query('SELECT COALESCE(MAX(no), 0) FROM rounds')->fetchColumn();
    $nextNo = $maxNo + 1;
    if ($nextNo > 20) throw new AppException('Maximum of 20 rounds reached.');

    $name = trim((string) ($cfg['name'] ?? "Round {$nextNo}"));
    if ($name === '') $name = "Round {$nextNo}";
    $diff = in_array($cfg['difficulty'] ?? '', ['easy', 'medium', 'hard', 'very_hard', 'extreme'], true)
        ? $cfg['difficulty']
        : ($nextNo === 1 ? 'easy' : ($nextNo === 2 ? 'medium' : 'hard'));
    $progressive = isset($cfg['progressive']) ? ((bool) $cfg['progressive'] ? 1 : 0) : 1;
    $capMode = in_array($cfg['captcha_mode'] ?? '', CAPTCHA_MODES, true) ? $cfg['captcha_mode'] : 'mixed';
    $stagesPer = 1;
    $duration = max(1, (int) ($cfg['duration_min'] ?? 25));
    $target   = max(0, (int) ($cfg['target'] ?? 0));
    $maxTeams = max(0, (int) ($cfg['max_teams'] ?? 0)); // 0 = every team
    $skipPen  = max(0, (int) ($cfg['skip_penalty_s'] ?? 25));
    $maxWrong = max(1, (int) ($cfg['max_wrong'] ?? 4));
    $lockoutS = max(0, (int) ($cfg['lockout_s'] ?? 30));
    $qualTop  = max(0, (int) ($cfg['qualify_top'] ?? 10));

    $stmt = $pdo->prepare('
        INSERT INTO rounds (no, name, difficulty, progressive, captcha_mode, stages_per_captcha, duration_min, target, max_teams, skip_penalty_s, max_wrong, lockout_s, qualify_top)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ');
    $stmt->execute([$nextNo, $name, $diff, $progressive, $capMode, $stagesPer, $duration, $target, $maxTeams, $skipPen, $maxWrong, $lockoutS, $qualTop]);

    return get_round($nextNo);
}

function delete_round(int $no): void {
    $pdo = db();
    $r = get_round($no);
    if ($r['status'] === 'live') throw new AppException('Cannot delete a live round.');
    $total = (int) $pdo->query('SELECT COUNT(*) FROM rounds')->fetchColumn();
    if ($total <= 1) throw new AppException('At least one round must exist.');
    $maxNo = (int) $pdo->query('SELECT MAX(no) FROM rounds')->fetchColumn();
    if ($no !== $maxNo) throw new AppException('Only the last round can be deleted so round numbers stay sequential.');

    $pdo->prepare('DELETE FROM rounds WHERE no = ?')->execute([$no]);
}

function update_round_config(int $no, array $cfg): array {
    $r = get_round($no);
    if ($r['status'] === 'live') throw new AppException('Cannot change settings while the round is live.');

    $name = trim((string) ($cfg['name'] ?? $r['name']));
    if ($name === '') throw new AppException('Round name is required.');

    $diff = (string) ($cfg['difficulty'] ?? $r['difficulty']);
    if (!in_array($diff, ['easy', 'medium', 'hard', 'very_hard', 'extreme'], true)) {
        throw new AppException('Invalid difficulty.');
    }

    $progressive = isset($cfg['progressive']) ? ((bool) $cfg['progressive'] ? 1 : 0) : ($r['progressive'] ? 1 : 0);
    $capMode = (string) ($cfg['captcha_mode'] ?? ($r['captcha_mode'] ?? 'mixed'));
    if (!in_array($capMode, CAPTCHA_MODES, true)) {
        throw new AppException('Invalid captcha mode.');
    }

    $numFields = ['stages_per_captcha', 'duration_min', 'target', 'max_teams', 'skip_penalty_s', 'max_wrong', 'lockout_s', 'qualify_top'];
    $vals = [];
    foreach ($numFields as $f) {
        $v = array_key_exists($f, $cfg) && $cfg[$f] !== '' ? $cfg[$f] : $r[$f];
        if (!is_numeric($v) || (int) $v < 0) {
            throw new AppException("Invalid value for {$f}.");
        }
        $vals[$f] = (int) $v;
    }
    $vals['stages_per_captcha'] = 1;
    if ($vals['duration_min'] < 1 || $vals['max_wrong'] < 1) {
        throw new AppException('Duration and max wrong tries must be at least 1.');
    }

    $stmt = db()->prepare('
        UPDATE rounds
        SET name = ?, difficulty = ?, progressive = ?, captcha_mode = ?, stages_per_captcha = ?, duration_min = ?, target = ?, max_teams = ?,
            skip_penalty_s = ?, max_wrong = ?, lockout_s = ?, qualify_top = ?
        WHERE no = ?
    ');
    $stmt->execute([
        $name, $diff, $progressive, $capMode, $vals['stages_per_captcha'],
        $vals['duration_min'], $vals['target'], $vals['max_teams'],
        $vals['skip_penalty_s'], $vals['max_wrong'], $vals['lockout_s'], $vals['qualify_top'],
        $no,
    ]);

    return get_round($no);
}

function set_team_eligible(int $no, int $teamId, bool $eligible): void {
    $r = get_round($no);
    if ($r['status'] !== 'pending') {
        throw new AppException('Eligibility can only change before the round starts.');
    }
    $pdo = db();
    if ($eligible) {
        $pdo->prepare('INSERT IGNORE INTO round_teams (round_no, team_id) VALUES (?, ?)')->execute([$no, $teamId]);
    } else {
        $pdo->prepare('DELETE FROM round_teams WHERE round_no = ? AND team_id = ?')->execute([$no, $teamId]);
    }
}

function qualify_teams_for_round(int $no, ?int &$excludedEmpty = null): int {
    $excludedEmpty = 0;
    $r = get_round($no);
    if ($r['status'] !== 'pending') throw new AppException('Round already started.');
    $pdo = db();

    if ($no === 1) {
        // Prefer teams with members; if none have members yet, include all teams
        $ids = $pdo->query('SELECT DISTINCT team_id FROM participants WHERE team_id IS NOT NULL ORDER BY team_id ASC')->fetchAll(PDO::FETCH_COLUMN);
        if (!$ids) {
            $ids = $pdo->query('SELECT id FROM teams ORDER BY id ASC')->fetchAll(PDO::FETCH_COLUMN);
        } else {
            $excludedEmpty = (int) $pdo->query('SELECT COUNT(*) FROM teams')->fetchColumn() - count($ids);
        }
        if ($r['max_teams'] > 0 && count($ids) > $r['max_teams']) {
            $ids = array_slice($ids, 0, $r['max_teams']);
        }
    } else {
        $prev = get_round($no - 1);
        if ($prev['status'] !== 'ended') {
            throw new AppException('Round ' . ($no - 1) . ' has not ended yet.');
        }
        $limit = $r['max_teams'] > 0 ? $r['max_teams'] : ($prev['qualify_top'] > 0 ? $prev['qualify_top'] : 9999);
        if ($prev['qualify_top'] > 0 && $r['max_teams'] > 0) {
            $limit = min($prev['qualify_top'], $r['max_teams']);
        }
        $board = get_leaderboard($no - 1, true);
        $ids = array_map(fn($row) => $row['team_id'], array_slice($board, 0, $limit));
    }

    $pdo->beginTransaction();
    try {
        $pdo->prepare('DELETE FROM round_teams WHERE round_no = ?')->execute([$no]);
        $ins = $pdo->prepare('INSERT INTO round_teams (round_no, team_id) VALUES (?, ?)');
        foreach ($ids as $tid) {
            $ins->execute([$no, (int) $tid]);
        }
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }

    return count($ids);
}

function start_round(int $no): void {
    tick_rounds();
    $pdo = db();
    $pdo->beginTransaction();
    try {
        $stmt = $pdo->prepare('SELECT * FROM rounds WHERE no = ? FOR UPDATE');
        $stmt->execute([$no]);
        $r = $stmt->fetch();
        if (!$r) throw new AppException('Round not found.', 404);
        if ($r['status'] !== 'pending') throw new AppException('Round already started — reset it first.');

        if ($no > 1) {
            $prevStmt = $pdo->prepare('SELECT status FROM rounds WHERE no = ?');
            $prevStmt->execute([$no - 1]);
            $prevStatus = $prevStmt->fetchColumn();
            if ($prevStatus !== false && $prevStatus !== 'ended') {
                throw new AppException('Round ' . ($no - 1) . ' must be ended before Round ' . $no . ' can start.');
            }
        }

        $live = $pdo->query("SELECT no FROM rounds WHERE status = 'live' LIMIT 1")->fetchColumn();
        if ($live) throw new AppException("Round {$live} is still live.");

        $cntStmt = $pdo->prepare('SELECT COUNT(*) FROM round_teams WHERE round_no = ?');
        $cntStmt->execute([$no]);
        $teamCount = (int) $cntStmt->fetchColumn();

        if ($teamCount === 0 && $no === 1) {
            $ids = $pdo->query('SELECT DISTINCT team_id FROM participants WHERE team_id IS NOT NULL ORDER BY team_id ASC')->fetchAll(PDO::FETCH_COLUMN);
            if (!$ids) {
                $ids = $pdo->query('SELECT id FROM teams ORDER BY id ASC')->fetchAll(PDO::FETCH_COLUMN);
            }
            if ((int) $r['max_teams'] > 0 && count($ids) > (int) $r['max_teams']) {
                $ids = array_slice($ids, 0, (int) $r['max_teams']);
            }
            $ins = $pdo->prepare('INSERT INTO round_teams (round_no, team_id) VALUES (1, ?)');
            foreach ($ids as $tid) {
                $ins->execute([(int) $tid]);
            }
            $teamCount = count($ids);
        }

        if ($teamCount === 0) {
            throw new AppException('No teams are enrolled in this round.');
        }

        $t = now_ms();
        $endsAt = $t + ((int) $r['duration_min']) * 60000;
        $pdo->prepare("UPDATE rounds SET status = 'live', started_at = ?, ends_at = ?, ended_at = NULL WHERE no = ?")
            ->execute([$t, $endsAt, $no]);
        $pdo->commit();
        invalidate_leaderboard_cache($no);
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
}

function end_round(int $no): void {
    $pdo = db();
    $pdo->beginTransaction();
    try {
        $stmt = $pdo->prepare('SELECT * FROM rounds WHERE no = ? FOR UPDATE');
        $stmt->execute([$no]);
        $r = $stmt->fetch();
        if (!$r || $r['status'] !== 'live') throw new AppException('Round is not live.');

        $t = now_ms();
        $pdo->prepare("UPDATE rounds SET status = 'ended', ended_at = ? WHERE no = ?")->execute([$t, $no]);
        $pdo->prepare("UPDATE captchas SET status = 'void', resolved_at = ? WHERE round_no = ? AND status = 'active'")->execute([$t, $no]);
        purge_captcha_payloads('round_no = ?', [$no]);
        $pdo->commit();
        invalidate_leaderboard_cache($no);
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
}

function extend_round(int $no, float $minutes): void {
    if ($minutes == 0 || !is_finite($minutes)) throw new AppException('Invalid minutes.');
    $pdo = db();
    $pdo->beginTransaction();
    try {
        $stmt = $pdo->prepare('SELECT * FROM rounds WHERE no = ? FOR UPDATE');
        $stmt->execute([$no]);
        $r = $stmt->fetch();
        if (!$r || $r['status'] !== 'live') throw new AppException('Round is not live.');

        $t = now_ms();
        $nextEnd = max($t + 5000, (int) $r['ends_at'] + (int) round($minutes * 60000));
        $pdo->prepare('UPDATE rounds SET ends_at = ? WHERE no = ?')->execute([$nextEnd, $no]);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
}

function reset_round(int $no): void {
    $cur = get_round($no);
    if ($cur['status'] === 'live') throw new AppException('End the round before resetting it.');
    $pdo = db();
    $pdo->beginTransaction();
    try {
        $pdo->prepare('DELETE FROM captchas WHERE round_no = ?')->execute([$no]);
        $pdo->prepare('
            UPDATE round_teams
            SET solved = 0, skipped = 0, wrong = 0, lockouts = 0, locked_until = 0,
                skip_penalty_s = 0, lockout_penalty_s = 0,
                last_action = NULL, last_action_at = NULL, last_solved_at = NULL, finished_at = NULL
            WHERE round_no = ?
        ')->execute([$no]);
        $pdo->prepare("UPDATE rounds SET status = 'pending', started_at = NULL, ends_at = NULL, ended_at = NULL WHERE no = ?")->execute([$no]);
        $pdo->commit();
        invalidate_leaderboard_cache($no);
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
}

function team_live_status(array $rt, array $round, int $t): string {
    if ((int) $rt['locked_until'] > $t) return 'Locked Out';
    if ($rt['finished_at'] !== null) return 'Finished';
    if ($round['status'] !== 'live') return 'Idle';
    if (
        in_array($rt['last_action'], ['solved', 'skipped'], true) &&
        $rt['last_action_at'] !== null &&
        ($t - (int) $rt['last_action_at']) < 4000
    ) {
        return $rt['last_action'] === 'solved' ? 'Solved' : 'Skipped';
    }
    return 'Active';
}

function leaderboard_cache_dir(): string {
    return __DIR__ . '/data/cache';
}

function invalidate_leaderboard_cache(?int $no = null): void {
    $dir = leaderboard_cache_dir();
    if (!is_dir($dir)) return;
    $pattern = $no === null ? $dir . '/lb_*.json' : $dir . "/lb_{$no}_*.json";
    foreach (glob($pattern) ?: [] as $file) {
        @unlink($file);
    }
}

function get_leaderboard(int $no, bool $isAdmin = false): array {
    $r = get_round($no);
    $cacheFile = leaderboard_cache_dir() . "/lb_{$no}_" . ($isAdmin ? 'adm' : 'pub') . '.json';
    $now = now_ms();
    if (!$isAdmin && is_file($cacheFile) && ($now - ((int) (@filemtime($cacheFile) * 1000))) < 1500) {
        $cached = json_decode((string) @file_get_contents($cacheFile), true);
        if (is_array($cached)) return $cached;
    }

    $pdo = db();
    $t = $now;
    $clock = $r['status'] === 'live' ? $t : ($r['ended_at'] ?? $t);

    $stmt = $pdo->prepare('
        SELECT rt.*, tm.team_code, tm.name AS team_name, tm.locked_session_hash
        FROM round_teams rt
        JOIN teams tm ON tm.id = rt.team_id
        WHERE rt.round_no = ?
    ');
    $stmt->execute([$no]);
    $rtRows = $stmt->fetchAll();
    if (!$rtRows) return [];

    $teamIds = array_map(fn($x) => (int) $x['team_id'], $rtRows);
    $placeholders = implode(',', array_fill(0, count($teamIds), '?'));
    $mStmt = $pdo->prepare("SELECT id, team_id, name, student_id, department FROM participants WHERE team_id IN ({$placeholders}) ORDER BY name ASC");
    $mStmt->execute($teamIds);
    $membersByTeam = [];
    foreach ($mStmt->fetchAll() as $m) {
        $tid = (int) $m['team_id'];
        if ($isAdmin) {
            $membersByTeam[$tid][] = [
                'id'         => (int) $m['id'],
                'name'       => $m['name'],
                'student_id' => $m['student_id'],
                'department' => $m['department'],
            ];
        } else {
            $membersByTeam[$tid][] = [
                'name' => $m['name'],
            ];
        }
    }

    $out = [];
    foreach ($rtRows as $row) {
        $tid = (int) $row['team_id'];
        $finishedAt = $row['finished_at'] !== null ? (int) $row['finished_at'] : null;
        $lastSolvedAt = $row['last_solved_at'] !== null ? (int) $row['last_solved_at'] : null;
        $elapsedMs = 0;
        if ($r['started_at'] !== null) {
            $refClock = $finishedAt ?? $lastSolvedAt ?? $clock;
            $elapsedMs = max(0, $refClock - (int) $r['started_at']);
        }
        $skipPen = (int) $row['skip_penalty_s'];
        $lockPen = (int) $row['lockout_penalty_s'];
        $status = team_live_status($row, $r, $t);

        $item = [
            'team_id'           => $tid,
            'team_code'         => $row['team_code'],
            'team_name'         => $row['team_name'],
            'status'            => $status,
            'solved'            => (int) $row['solved'],
            'skipped'           => (int) $row['skipped'],
            'wrong'             => (int) $row['wrong'],
            'lockouts'          => (int) $row['lockouts'],
            'locked_until'      => (int) $row['locked_until'],
            'skip_penalty_s'    => $skipPen,
            'lockout_penalty_s' => $lockPen,
            'elapsed_ms'        => $elapsedMs,
            'effective_ms'      => $elapsedMs + ($skipPen + $lockPen) * 1000,
            'finished_at'       => $finishedAt,
            'finish_order'      => null,
            'members'           => $membersByTeam[$tid] ?? [],
        ];
        if ($isAdmin) {
            $item['device_locked'] = !empty($row['locked_session_hash']);
        }
        $out[] = $item;
    }

    // Assign finish_order among teams that completed target
    $finishedIdx = [];
    foreach ($out as $idx => $item) {
        if ($item['finished_at'] !== null) $finishedIdx[] = $idx;
    }
    usort($finishedIdx, fn($a, $b) => $out[$a]['finished_at'] <=> $out[$b]['finished_at']);
    foreach ($finishedIdx as $order => $idx) {
        $out[$idx]['finish_order'] = $order + 1;
    }

    // Sort by solved DESC, effective_ms ASC, wrong ASC, skipped ASC, lockouts ASC, finished_at ASC (nulls last)
    usort($out, function ($a, $b) {
        if ($a['solved'] !== $b['solved']) return $b['solved'] <=> $a['solved'];
        if ($a['effective_ms'] !== $b['effective_ms']) return $a['effective_ms'] <=> $b['effective_ms'];
        if ($a['wrong'] !== $b['wrong']) return $a['wrong'] <=> $b['wrong'];
        if ($a['skipped'] !== $b['skipped']) return $a['skipped'] <=> $b['skipped'];
        if ($a['lockouts'] !== $b['lockouts']) return $a['lockouts'] <=> $b['lockouts'];
        $fa = $a['finished_at'] ?? PHP_INT_MAX;
        $fb = $b['finished_at'] ?? PHP_INT_MAX;
        if ($fa !== $fb) return $fa <=> $fb;
        $codeCmp = strnatcasecmp($a['team_code'], $b['team_code']);
        return $codeCmp !== 0 ? $codeCmp : ($a['team_id'] <=> $b['team_id']);
    });

    // Standard competition ranking (1, 1, 3) when all scoring criteria match
    foreach ($out as $i => &$item) {
        if ($i > 0) {
            $prev = $out[$i - 1];
            $tied = $item['solved'] === $prev['solved']
                && $item['effective_ms'] === $prev['effective_ms']
                && $item['wrong'] === $prev['wrong']
                && $item['skipped'] === $prev['skipped']
                && $item['lockouts'] === $prev['lockouts']
                && $item['finished_at'] === $prev['finished_at'];
            $item['rank'] = $tied ? $prev['rank'] : ($i + 1);
        } else {
            $item['rank'] = 1;
        }
    }
    unset($item);

    if (!$isAdmin) {
        $dir = leaderboard_cache_dir();
        if (!is_dir($dir)) @mkdir($dir, 0700, true);
        @file_put_contents($cacheFile, json_encode($out, JSON_UNESCAPED_UNICODE), LOCK_EX);
    }

    return $out;
}

function export_round_csv(int $no): string {
    $rows = get_leaderboard($no, true);
    $esc = fn($v) => '"' . str_replace('"', '""', (string) ($v ?? '')) . '"';
    $lines = [
        implode(',', array_map($esc, [
            'Rank', 'Team ID', 'Team Name', 'Members', 'Solved', 'Skipped', 'Lockouts',
            'Skip Penalty (s)', 'Lockout Penalty (s)', 'Elapsed (s)', 'Effective (s)', 'Finish Order',
        ])),
    ];
    foreach ($rows as $r) {
        $memStr = implode('; ', array_map(fn($m) => "{$m['name']} ({$m['student_id']})", $r['members']));
        $lines[] = implode(',', array_map($esc, [
            $r['rank'],
            $r['team_code'],
            $r['team_name'],
            $memStr,
            $r['solved'],
            $r['skipped'],
            $r['lockouts'],
            $r['skip_penalty_s'],
            $r['lockout_penalty_s'],
            number_format($r['elapsed_ms'] / 1000, 1, '.', ''),
            number_format($r['effective_ms'] / 1000, 1, '.', ''),
            $r['finish_order'] ?? '',
        ]));
    }
    return implode("\n", $lines);
}

// ---------- Team Arena (1 Shared Device) ----------

function current_display_round(): ?array {
    $pdo = db();
    $live = $pdo->query("SELECT * FROM rounds WHERE status = 'live' ORDER BY no ASC LIMIT 1")->fetch();
    if ($live) return format_round_row($live);

    $ended = $pdo->query("SELECT * FROM rounds WHERE status = 'ended' ORDER BY no DESC LIMIT 1")->fetch();
    if ($ended) return format_round_row($ended);

    $first = $pdo->query("SELECT * FROM rounds ORDER BY no ASC LIMIT 1")->fetch();
    return $first ? format_round_row($first) : null;
}

function issue_unique_captcha(PDO $pdo, array $round, int $teamId, int $stepNo, int $stageNo = 1, ?int $totalStages = null): array {
    $ins = $pdo->prepare('
        INSERT INTO captchas (round_no, team_id, step_no, stage_no, total_stages, type, prompt, meta_json, answer, dup_key, image_data, status, wrong_streak, issued_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, \'active\', ?, ?)
    ');
    $t = now_ms();
    $mode = $round['captcha_mode'] ?? 'mixed';
    $total = 1;
    $stageNo = 1;

    // Skipping must not wash away wrong answers: a fresh captcha after a skip inherits the previous streak.
    $lastStmt = $pdo->prepare('SELECT status, wrong_streak FROM captchas WHERE round_no = ? AND team_id = ? ORDER BY id DESC LIMIT 1');
    $lastStmt->execute([(int) $round['no'], $teamId]);
    $last = $lastStmt->fetch();
    $carry = ($last && $last['status'] === 'skipped') ? (int) $last['wrong_streak'] : 0;

    for ($attempt = 0; $attempt < 50; $attempt++) {
        $cap = generate_captcha($round['difficulty'], $stepNo, (int) $round['target'], (bool) $round['progressive'], $mode, $stageNo, $total);
        $metaJson = !empty($cap['meta']) ? json_encode($cap['meta'], JSON_UNESCAPED_UNICODE) : null;
        try {
            $ins->execute([
                (int) $round['no'],
                $teamId,
                $stepNo,
                $stageNo,
                $total,
                $cap['type'],
                $cap['prompt'],
                $metaJson,
                $cap['text'],
                $cap['dup_key'],
                $cap['image'],
                $carry,
                $t,
            ]);
            return [
                'id'           => (int) $pdo->lastInsertId(),
                'step_no'      => $stepNo,
                'stage_no'     => $stageNo,
                'total_stages' => $total,
                'type'         => $cap['type'],
                'prompt'       => $cap['prompt'],
                'meta_json'    => $metaJson,
                'image_data'   => $cap['image'],
                'wrong_streak' => $carry,
            ];
        } catch (PDOException $e) {
            if ($e->getCode() !== '23000' || $attempt >= 49) {
                throw $e;
            }
        }
    }
    throw new RuntimeException('Unable to generate unique captcha.');
}

function get_team_play_state(int $teamId, int $knownCaptchaId = 0, bool $includeTeam = true): array {
    tick_rounds();
    $pdo = db();
    $t = now_ms();

    $tmStmt = $pdo->prepare('SELECT id, team_code, name FROM teams WHERE id = ?');
    $tmStmt->execute([$teamId]);
    $team = $tmStmt->fetch();
    if (!$team) throw new AppException('Team not found.', 404);

    $members = null;
    if ($includeTeam) {
        $mStmt = $pdo->prepare('SELECT id, name, student_id, department FROM participants WHERE team_id = ? ORDER BY name ASC');
        $mStmt->execute([$teamId]);
        $members = array_map(fn($m) => [
            'id'         => (int) $m['id'],
            'name'       => $m['name'],
            'student_id' => $m['student_id'],
            'department' => $m['department'],
        ], $mStmt->fetchAll());
    }

    $allRounds = array_map(
        fn($r) => [
            'no'         => (int) $r['no'],
            'name'       => $r['name'],
            'status'     => $r['status'],
            'difficulty' => $r['difficulty'],
        ],
        $pdo->query('SELECT no, name, status, difficulty FROM rounds ORDER BY no ASC')->fetchAll()
    );

    $r = current_display_round();
    $teamOut = [
        'id'        => (int) $team['id'],
        'team_code' => $team['team_code'],
        'name'      => $team['name'],
    ];
    if ($members !== null) {
        $teamOut['members'] = $members;
    }

    $base = [
        'serverNow' => $t,
        'rounds'    => $allRounds,
        'round'     => $r,
        'team'      => $teamOut,
        'eligible'  => false,
    ];
    if (!$r) return $base;

    $rtStmt = $pdo->prepare('SELECT * FROM round_teams WHERE round_no = ? AND team_id = ?');
    $rtStmt->execute([$r['no'], $teamId]);
    $tr = $rtStmt->fetch();
    if (!$tr) return $base;

    $base['eligible'] = true;
    $board = get_leaderboard($r['no'], false);
    $mine = null;
    foreach ($board as $b) {
        if ($b['team_id'] === $teamId) {
            $mine = $b;
            break;
        }
    }

    $base['board'] = [
        'rank'         => $mine['rank'] ?? 1,
        'total'        => count($board),
        'finish_order' => $mine['finish_order'] ?? null,
    ];
    $base['progress'] = [
        'solved'            => (int) $tr['solved'],
        'target'            => $r['target'],
        'skipped'           => (int) $tr['skipped'],
        'wrong'             => (int) $tr['wrong'],
        'lockouts'          => (int) $tr['lockouts'],
        'skip_penalty_s'    => (int) $tr['skip_penalty_s'],
        'lockout_penalty_s' => (int) $tr['lockout_penalty_s'],
        'elapsed_ms'        => $mine['elapsed_ms'] ?? 0,
        'effective_ms'      => $mine['effective_ms'] ?? 0,
        'finished_at'       => $tr['finished_at'] !== null ? (int) $tr['finished_at'] : null,
    ];

    if ($r['status'] !== 'live' || $tr['finished_at'] !== null) {
        return $base;
    }

    // Fast lock-free read of active captcha; only open FOR UPDATE transaction if one needs to be issued
    $cCols = 'id, step_no, stage_no, total_stages, type, wrong_streak';
    $cStmt = $pdo->prepare("SELECT id, step_no, stage_no, total_stages, type, prompt, meta_json, image_data, wrong_streak FROM captchas WHERE round_no = ? AND team_id = ? AND status = 'active' LIMIT 1");
    $cStmt->execute([$r['no'], $teamId]);
    $c = $cStmt->fetch();
    $trLocked = $tr;

    if (!$c) {
        $pdo->beginTransaction();
        try {
            $lockRt = $pdo->prepare('SELECT * FROM round_teams WHERE round_no = ? AND team_id = ? FOR UPDATE');
            $lockRt->execute([$r['no'], $teamId]);
            $trLocked = $lockRt->fetch();
            if (!$trLocked || $trLocked['finished_at'] !== null) {
                $pdo->commit();
                return $base;
            }

            $cLock = $pdo->prepare("SELECT id, step_no, stage_no, total_stages, type, prompt, meta_json, image_data, wrong_streak FROM captchas WHERE round_no = ? AND team_id = ? AND status = 'active' LIMIT 1 FOR UPDATE");
            $cLock->execute([$r['no'], $teamId]);
            $c = $cLock->fetch();
            if (!$c) {
                $stepNo = (int) $r['target'] > 0
                    ? min((int) $r['target'], ((int) $trLocked['solved']) + 1)
                    : ((int) $trLocked['solved']) + 1;
                $c = issue_unique_captcha($pdo, $r, $teamId, $stepNo, 1, 1);
            }
            $pdo->commit();
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    $lockedUntil = (int) $trLocked['locked_until'];
    $base['player'] = [
        'locked_until' => $lockedUntil,
        'wrong_streak' => (int) $c['wrong_streak'],
        'max_wrong'    => $r['max_wrong'],
        'lock_reason'  => ($lockedUntil > $t && ($trLocked['last_action'] ?? null) === 'skipped') ? 'skip' : 'wrong',
        'solved'       => (int) $trLocked['solved'],
        'skipped'      => (int) $trLocked['skipped'],
    ];
    if ($lockedUntil > $t) {
        $base['captcha'] = [
            'id'           => (int) $c['id'],
            'step_no'      => (int) $c['step_no'],
            'stage_no'     => (int) ($c['stage_no'] ?? 1),
            'total_stages' => (int) ($c['total_stages'] ?? 1),
            'type'         => $c['type'] ?? 'text',
            'locked'       => true,
        ];
    } elseif ($knownCaptchaId > 0 && (int) $c['id'] === $knownCaptchaId) {
        $base['captcha'] = [
            'id'            => (int) $c['id'],
            'step_no'       => (int) $c['step_no'],
            'stage_no'      => (int) ($c['stage_no'] ?? 1),
            'total_stages'  => (int) ($c['total_stages'] ?? 1),
            'type'          => $c['type'] ?? 'text',
            'target'        => $r['target'],
            'caseSensitive' => in_array($r['difficulty'], ['hard', 'very_hard', 'extreme'], true) && ($c['type'] ?? 'text') === 'text',
            'unchanged'     => true,
        ];
    } else {
        $base['captcha'] = [
            'id'            => (int) $c['id'],
            'step_no'       => (int) $c['step_no'],
            'stage_no'      => (int) ($c['stage_no'] ?? 1),
            'total_stages'  => (int) ($c['total_stages'] ?? 1),
            'type'          => $c['type'] ?? 'text',
            'prompt'        => $c['prompt'] ?? null,
            'meta'          => !empty($c['meta_json']) ? json_decode($c['meta_json'], true) : null,
            'target'        => $r['target'],
            'caseSensitive' => in_array($r['difficulty'], ['hard', 'very_hard', 'extreme'], true) && ($c['type'] ?? 'text') === 'text',
            'image'         => $c['image_data'],
        ];
    }

    return $base;
}

function submit_team_answer(int $teamId, int $captchaId, string $answer): array {
    tick_rounds();
    $pdo = db();
    $t = now_ms();

    $pdo->beginTransaction();
    try {
        $rStmt = $pdo->query("SELECT * FROM rounds WHERE status = 'live' LIMIT 1 FOR UPDATE");
        $r = $rStmt->fetch();
        if (!$r) throw new AppException('No round is live right now.');

        $rtStmt = $pdo->prepare('SELECT * FROM round_teams WHERE round_no = ? AND team_id = ? FOR UPDATE');
        $rtStmt->execute([(int) $r['no'], $teamId]);
        $tr = $rtStmt->fetch();
        if (!$tr) throw new AppException('Your team is not enrolled in this round.');
        if ($tr['finished_at'] !== null) throw new AppException('Your team has already completed this round.');
        if ((int) $tr['locked_until'] > $t) throw new AppException('Your team is currently locked out.', 423);

        $cStmt = $pdo->prepare("SELECT * FROM captchas WHERE round_no = ? AND team_id = ? AND status = 'active' LIMIT 1 FOR UPDATE");
        $cStmt->execute([(int) $r['no'], $teamId]);
        $c = $cStmt->fetch();
        if (!$c || (int) $c['id'] !== $captchaId) {
            throw new AppException('This captcha is no longer active — reloading.', 409);
        }

        if (verify_captcha_submission($c, $r['difficulty'], $answer)) {
            $pdo->prepare("UPDATE captchas SET status = 'solved', resolved_at = ?, image_data = '', meta_json = NULL WHERE id = ?")
                ->execute([$t, (int) $c['id']]);

            $newSolved = ((int) $tr['solved']) + 1;
            $target = (int) $r['target'];
            $finishedAt = ($target > 0 && $newSolved >= $target) ? $t : null;

            $pdo->prepare("
                UPDATE round_teams
                SET solved = ?, last_solved_at = ?, last_action = 'solved', last_action_at = ?, finished_at = COALESCE(finished_at, ?)
                WHERE round_no = ? AND team_id = ?
            ")->execute([$newSolved, $t, $t, $finishedAt, (int) $r['no'], $teamId]);

            if ($finishedAt !== null) {
                $pdo->prepare("UPDATE captchas SET status = 'void', resolved_at = ?, image_data = '', meta_json = NULL WHERE round_no = ? AND team_id = ? AND status = 'active'")
                    ->execute([$t, (int) $r['no'], $teamId]);
            }

            $pdo->commit();
            invalidate_leaderboard_cache((int) $r['no']);
            return ['result' => 'correct', 'finished' => $finishedAt !== null, 'solved' => $newSolved];
        }

        // Wrong answer
        $newWrong = ((int) $tr['wrong']) + 1;
        $streak = ((int) $c['wrong_streak']) + 1;
        $maxWrong = (int) $r['max_wrong'];
        $lockoutS = (int) $r['lockout_s'];

        if ($streak >= $maxWrong) {
            $lockedUntil = $t + $lockoutS * 1000;
            $pdo->prepare('UPDATE captchas SET wrong_streak = 0 WHERE id = ?')->execute([(int) $c['id']]);
            $pdo->prepare("
                UPDATE round_teams
                SET wrong = ?, lockouts = lockouts + 1, locked_until = ?, lockout_penalty_s = lockout_penalty_s + ?,
                    last_action = 'locked', last_action_at = ?
                WHERE round_no = ? AND team_id = ?
            ")->execute([$newWrong, $lockedUntil, $lockoutS, $t, (int) $r['no'], $teamId]);
            $pdo->commit();
            invalidate_leaderboard_cache((int) $r['no']);
            return ['result' => 'locked', 'lockout_s' => $lockoutS];
        }

        $pdo->prepare('UPDATE captchas SET wrong_streak = ? WHERE id = ?')->execute([$streak, (int) $c['id']]);
        $pdo->prepare('UPDATE round_teams SET wrong = ? WHERE round_no = ? AND team_id = ?')
            ->execute([$newWrong, (int) $r['no'], $teamId]);
        $pdo->commit();
        return ['result' => 'wrong', 'wrong_streak' => $streak, 'max_wrong' => $maxWrong];
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
}

function skip_team_captcha(int $teamId, int $captchaId): array {
    tick_rounds();
    $pdo = db();
    $t = now_ms();

    $pdo->beginTransaction();
    try {
        $rStmt = $pdo->query("SELECT * FROM rounds WHERE status = 'live' LIMIT 1 FOR UPDATE");
        $r = $rStmt->fetch();
        if (!$r) throw new AppException('No round is live right now.');

        $rtStmt = $pdo->prepare('SELECT * FROM round_teams WHERE round_no = ? AND team_id = ? FOR UPDATE');
        $rtStmt->execute([(int) $r['no'], $teamId]);
        $tr = $rtStmt->fetch();
        if (!$tr) throw new AppException('Your team is not enrolled in this round.');
        if ($tr['finished_at'] !== null) throw new AppException('Your team has already completed this round.');
        if ((int) $tr['locked_until'] > $t) throw new AppException('Your team is currently locked out.', 423);

        $cStmt = $pdo->prepare("SELECT * FROM captchas WHERE round_no = ? AND team_id = ? AND status = 'active' LIMIT 1 FOR UPDATE");
        $cStmt->execute([(int) $r['no'], $teamId]);
        $c = $cStmt->fetch();
        if (!$c || (int) $c['id'] !== $captchaId) {
            throw new AppException('This captcha is no longer active — reloading.', 409);
        }

        $pen = (int) $r['skip_penalty_s'];
        // wrong_streak stays on the row so the next captcha inherits it (see issue_unique_captcha)
        $pdo->prepare("UPDATE captchas SET status = 'skipped', resolved_at = ?, image_data = '', meta_json = NULL WHERE id = ?")->execute([$t, (int) $c['id']]);
        // A skip costs real time: the team is frozen for the penalty, and it is also added to effective time.
        $pdo->prepare("
            UPDATE round_teams
            SET skipped = skipped + 1, skip_penalty_s = skip_penalty_s + ?, locked_until = ?, last_action = 'skipped', last_action_at = ?
            WHERE round_no = ? AND team_id = ?
        ")->execute([$pen, $t + $pen * 1000, $t, (int) $r['no'], $teamId]);

        $pdo->commit();
        invalidate_leaderboard_cache((int) $r['no']);
        return ['result' => 'skipped', 'penalty_s' => $pen];
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
}

// ---------- Participants & Forminator Import ----------

function normalize_student_id(string $raw): string {
    $clean = trim($raw);
    if (preg_match('/^\d{2}-\d{5}-\d$/', $clean)) return $clean;
    $digits = preg_replace('/\D/', '', $clean);
    if (strlen($digits) === 8) {
        return substr($digits, 0, 2) . '-' . substr($digits, 2, 5) . '-' . substr($digits, 7, 1);
    }
    return $clean;
}

function clean_participant_input(array $b): array {
    $sid  = normalize_student_id((string) ($b['student_id'] ?? ''));
    $name = trim((string) ($b['name'] ?? ''));
    $email = trim((string) ($b['email'] ?? '')) ?: null;
    $phone = trim((string) ($b['phone'] ?? '')) ?: null;
    $dept  = trim((string) ($b['department'] ?? '')) ?: null;
    $extra = isset($b['extra']) && is_array($b['extra']) && count($b['extra']) > 0
        ? json_encode($b['extra'], JSON_UNESCAPED_UNICODE)
        : null;

    if (!preg_match(STUDENT_ID_RE, $sid)) {
        throw new AppException("Invalid Student ID '{$sid}' (must be 3–32 letters, digits, or dashes).");
    }
    if ($name === '') {
        throw new AppException('Participant name is required.');
    }
    if ($email !== null && !filter_var($email, FILTER_VALIDATE_EMAIL)) {
        throw new AppException("Invalid email '{$email}'.");
    }
    return [
        'student_id' => $sid,
        'name'       => $name,
        'email'      => $email,
        'phone'      => $phone,
        'department' => $dept,
        'extra_json' => $extra,
    ];
}

function list_participants(): array {
    $rows = db()->query('
        SELECT p.*, t.team_code, t.name AS team_name
        FROM participants p
        LEFT JOIN teams t ON t.id = p.team_id
        ORDER BY p.name ASC
    ')->fetchAll();

    return array_map(fn($r) => [
        'id'         => (int) $r['id'],
        'student_id' => $r['student_id'],
        'name'       => $r['name'],
        'email'      => $r['email'],
        'phone'      => $r['phone'],
        'department' => $r['department'],
        'extra'      => $r['extra_json'] ? json_decode($r['extra_json'], true) : null,
        'team_id'    => $r['team_id'] !== null ? (int) $r['team_id'] : null,
        'team_code'  => $r['team_code'],
        'team_name'  => $r['team_name'],
        'created_at' => (int) $r['created_at'],
    ], $rows);
}

function create_participant(array $body): int {
    $v = clean_participant_input($body);
    $pdo = db();
    $chk = $pdo->prepare('SELECT id FROM participants WHERE LOWER(student_id) = LOWER(?)');
    $chk->execute([$v['student_id']]);
    if ($chk->fetchColumn()) {
        throw new AppException('A participant with this Student ID already exists.');
    }
    $stmt = $pdo->prepare('
        INSERT INTO participants (student_id, name, email, phone, department, extra_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    ');
    $stmt->execute([$v['student_id'], $v['name'], $v['email'], $v['phone'], $v['department'], $v['extra_json'], now_ms()]);
    return (int) $pdo->lastInsertId();
}

function update_participant(int $id, array $body): void {
    $pdo = db();
    $curStmt = $pdo->prepare('SELECT * FROM participants WHERE id = ?');
    $curStmt->execute([$id]);
    $cur = $curStmt->fetch();
    if (!$cur) throw new AppException('Participant not found.', 404);

    $v = clean_participant_input(array_merge($cur, $body));
    $chk = $pdo->prepare('SELECT id FROM participants WHERE LOWER(student_id) = LOWER(?) AND id != ?');
    $chk->execute([$v['student_id'], $id]);
    if ($chk->fetchColumn()) {
        throw new AppException('Another participant already uses this Student ID.');
    }

    $pdo->prepare('
        UPDATE participants
        SET student_id = ?, name = ?, email = ?, phone = ?, department = ?
        WHERE id = ?
    ')->execute([$v['student_id'], $v['name'], $v['email'], $v['phone'], $v['department'], $id]);
}

function delete_participant(int $id): void {
    $pdo = db();
    $stmt = $pdo->prepare('SELECT team_id FROM participants WHERE id = ?');
    $stmt->execute([$id]);
    $p = $stmt->fetch();
    if (!$p) throw new AppException('Participant not found.', 404);
    if ($p['team_id'] !== null && any_round_live()) {
        throw new AppException('Cannot delete an assigned team member while a round is live.');
    }
    $pdo->prepare('DELETE FROM participants WHERE id = ?')->execute([$id]);
}

function import_participants_batch(array $rows, string $mode = 'upsert'): array {
    if ($mode === 'replace' && any_round_live()) {
        throw new AppException('Cannot replace the participant list while a round is live.');
    }
    $pdo = db();
    $existing = [];
    foreach ($pdo->query('SELECT id, student_id FROM participants') as $r) {
        $existing[strtolower($r['student_id'])] = (int) $r['id'];
    }

    $added = 0;
    $updated = 0;
    $removed = 0;
    $errors = [];
    $seenKeys = [];
    $t = now_ms();

    $insStmt = $pdo->prepare('
        INSERT INTO participants (student_id, name, email, phone, department, extra_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    ');
    $updStmt = $pdo->prepare('
        UPDATE participants
        SET name = ?,
            email = COALESCE(?, email),
            phone = COALESCE(?, phone),
            department = COALESCE(?, department),
            extra_json = COALESCE(?, extra_json)
        WHERE id = ?
    ');

    $pdo->beginTransaction();
    try {
        foreach ($rows as $idx => $raw) {
            try {
                $v = clean_participant_input(is_array($raw) ? $raw : []);
                $key = strtolower($v['student_id']);
                if (isset($seenKeys[$key])) {
                    $errors[] = 'Row ' . ($idx + 1) . ": Duplicate ID {$v['student_id']}";
                    continue;
                }
                $seenKeys[$key] = true;

                if (isset($existing[$key])) {
                    $updStmt->execute([
                        $v['name'],
                        $v['email'],
                        $v['phone'],
                        $v['department'],
                        $v['extra_json'],
                        $existing[$key],
                    ]);
                    $updated++;
                } else {
                    $insStmt->execute([
                        $v['student_id'],
                        $v['name'],
                        $v['email'],
                        $v['phone'],
                        $v['department'],
                        $v['extra_json'],
                        $t,
                    ]);
                    $added++;
                }
            } catch (Throwable $e) {
                $errors[] = 'Row ' . ($idx + 1) . ': ' . $e->getMessage();
            }
        }

        if ($mode === 'replace' && count($seenKeys) > 0) {
            foreach ($existing as $key => $pid) {
                if (!isset($seenKeys[$key])) {
                    $pdo->prepare('DELETE FROM participants WHERE id = ?')->execute([$pid]);
                    $removed++;
                }
            }
        }
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }

    return [
        'added'   => $added,
        'updated' => $updated,
        'removed' => $removed,
        'errors'  => $errors,
    ];
}

// ---------- Teams, Randomization & Strict 1-Device Lock ----------

function generate_readable_password(int $len = 6): string {
    $alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
    $max = strlen($alphabet) - 1;
    $pw = '';
    for ($i = 0; $i < $len; $i++) {
        $pw .= $alphabet[random_int(0, $max)];
    }
    return $pw;
}

function next_team_identifiers(PDO $pdo, string $prefix = 'CCP-'): array {
    $codes = array_flip($pdo->query('SELECT UPPER(team_code) FROM teams')->fetchAll(PDO::FETCH_COLUMN));
    $names = array_flip($pdo->query('SELECT LOWER(name) FROM teams')->fetchAll(PDO::FETCH_COLUMN));

    for ($i = 1; ; $i++) {
        $pad = str_pad((string) $i, 2, '0', STR_PAD_LEFT);
        $code = strtoupper($prefix . $pad);
        $name = "Team {$pad}";
        if (!isset($codes[$code]) && !isset($names[strtolower($name)])) {
            return [$code, $name];
        }
    }
}

function list_teams(): array {
    $pdo = db();
    $teams = $pdo->query('SELECT * FROM teams ORDER BY id ASC')->fetchAll();
    if (!$teams) return [];

    $membersByTeam = [];
    foreach ($pdo->query('SELECT id, team_id, name, student_id, department FROM participants WHERE team_id IS NOT NULL ORDER BY name ASC') as $m) {
        $tid = (int) $m['team_id'];
        $membersByTeam[$tid][] = [
            'id'         => (int) $m['id'],
            'name'       => $m['name'],
            'student_id' => $m['student_id'],
            'department' => $m['department'],
        ];
    }

    $roundsByTeam = [];
    foreach ($pdo->query('SELECT team_id, round_no FROM round_teams ORDER BY round_no ASC') as $rt) {
        $roundsByTeam[(int) $rt['team_id']][] = (int) $rt['round_no'];
    }

    $out = [];
    foreach ($teams as $t) {
        $tid = (int) $t['id'];
        $out[] = [
            'id'               => $tid,
            'team_code'        => $t['team_code'],
            'name'             => $t['name'],
            'password_plain'   => $t['password_plain'],
            'device_locked'    => !empty($t['locked_session_hash']),
            'device_locked_at' => $t['device_locked_at'] !== null ? (int) $t['device_locked_at'] : null,
            'created_at'       => (int) $t['created_at'],
            'members'          => $membersByTeam[$tid] ?? [],
            'rounds'           => $roundsByTeam[$tid] ?? [],
        ];
    }

    usort($out, fn($a, $b) => strnatcasecmp($a['name'], $b['name']));
    return $out;
}

function create_team(?string $name = null, array $memberIds = [], ?string $customPassword = null, ?array $members = null): array {
    if (any_round_live()) throw new AppException('Cannot create teams while a round is live.');
    $pdo = db();
    $settings = get_settings();
    [$autoCode, $autoName] = next_team_identifiers($pdo, $settings['team_prefix']);

    $finalName = trim((string) $name) ?: $autoName;
    $chk = $pdo->prepare('SELECT id FROM teams WHERE LOWER(name) = LOWER(?)');
    $chk->execute([$finalName]);
    if ($chk->fetchColumn()) throw new AppException('A team with that name already exists.');

    $plainPw = trim((string) $customPassword) ?: generate_readable_password(6);
    if (strlen($plainPw) < 4) throw new AppException('Team password must be at least 4 characters.');
    $hash = password_hash($plainPw, PASSWORD_DEFAULT);

    $pdo->beginTransaction();
    try {
        $stmt = $pdo->prepare('
            INSERT INTO teams (team_code, name, password_hash, password_plain, created_at)
            VALUES (?, ?, ?, ?, ?)
        ');
        $stmt->execute([$autoCode, $finalName, $hash, $plainPw, now_ms()]);
        $teamId = (int) $pdo->lastInsertId();

        if ($members !== null) {
            set_team_members_input_tx($pdo, $teamId, $members);
        } elseif ($memberIds) {
            set_team_members_tx($pdo, $teamId, $memberIds);
        }
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }

    return ['id' => $teamId, 'team_code' => $autoCode, 'name' => $finalName, 'password' => $plainPw];
}

function set_team_members_tx(PDO $pdo, int $teamId, array $memberIds): void {
    $pdo->prepare('UPDATE participants SET team_id = NULL WHERE team_id = ?')->execute([$teamId]);
    $uniqueIds = array_values(array_unique(array_map('intval', $memberIds)));
    if (!$uniqueIds) return;

    $upd = $pdo->prepare('UPDATE participants SET team_id = ? WHERE id = ?');
    foreach ($uniqueIds as $pid) {
        if ($pid > 0) $upd->execute([$teamId, $pid]);
    }
}

function set_team_members_input_tx(PDO $pdo, int $teamId, array $members): void {
    $cleaned = [];
    $seen = [];
    foreach ($members as $m) {
        if (!is_array($m)) continue;
        $sid = normalize_student_id((string) ($m['student_id'] ?? ''));
        $name = trim((string) ($m['name'] ?? ''));
        if ($sid === '' && $name === '') continue;
        if (!preg_match(STUDENT_ID_RE, $sid)) {
            throw new AppException("Invalid Student ID '{$sid}'.");
        }
        if ($name === '') {
            throw new AppException("Member name is required for Student ID {$sid}.");
        }
        $key = strtolower($sid);
        if (isset($seen[$key])) {
            throw new AppException("Duplicate Student ID '{$sid}' in team.");
        }
        $seen[$key] = true;
        $cleaned[] = ['student_id' => $sid, 'name' => $name];
    }

    $pdo->prepare('UPDATE participants SET team_id = NULL WHERE team_id = ?')->execute([$teamId]);
    if (!$cleaned) return;

    $findStmt = $pdo->prepare('SELECT id, team_id FROM participants WHERE LOWER(student_id) = LOWER(?) LIMIT 1');
    $updStmt  = $pdo->prepare('UPDATE participants SET name = ?, team_id = ? WHERE id = ?');
    $insStmt  = $pdo->prepare('INSERT INTO participants (student_id, name, team_id, created_at) VALUES (?, ?, ?, ?)');
    $t = now_ms();

    foreach ($cleaned as $item) {
        $findStmt->execute([$item['student_id']]);
        $existing = $findStmt->fetch();
        if ($existing) {
            if ($existing['team_id'] !== null && (int) $existing['team_id'] !== $teamId) {
                throw new AppException("Student ID {$item['student_id']} is already assigned to another team.");
            }
            $updStmt->execute([$item['name'], $teamId, (int) $existing['id']]);
        } else {
            $insStmt->execute([$item['student_id'], $item['name'], $teamId, $t]);
        }
    }
}

function update_team(int $teamId, array $body): void {
    $pdo = db();
    $stmt = $pdo->prepare('SELECT * FROM teams WHERE id = ?');
    $stmt->execute([$teamId]);
    $t = $stmt->fetch();
    if (!$t) throw new AppException('Team not found.', 404);

    $pdo->beginTransaction();
    try {
        if (isset($body['name'])) {
            $name = trim((string) $body['name']);
            if ($name === '') throw new AppException('Team name is required.');
            $chk = $pdo->prepare('SELECT id FROM teams WHERE LOWER(name) = LOWER(?) AND id != ?');
            $chk->execute([$name, $teamId]);
            if ($chk->fetchColumn()) throw new AppException('A team with that name already exists.');
            $pdo->prepare('UPDATE teams SET name = ? WHERE id = ?')->execute([$name, $teamId]);
        }

        if (isset($body['team_code'])) {
            $code = strtoupper(trim((string) $body['team_code']));
            if (!preg_match(STUDENT_ID_RE, $code)) throw new AppException('Invalid Team ID format.');
            $chk = $pdo->prepare('SELECT id FROM teams WHERE LOWER(team_code) = LOWER(?) AND id != ?');
            $chk->execute([$code, $teamId]);
            if ($chk->fetchColumn()) throw new AppException('Another team already uses that Team ID.');
            $pdo->prepare('UPDATE teams SET team_code = ? WHERE id = ?')->execute([$code, $teamId]);
        }

        if (!empty($body['regenerate_password']) || !empty($body['password'])) {
            $plain = !empty($body['password']) ? trim((string) $body['password']) : generate_readable_password(6);
            if (strlen($plain) < 4) throw new AppException('Team password must be at least 4 characters.');
            $hash = password_hash($plain, PASSWORD_DEFAULT);
            // Resetting password also clears device lock so the new password takes effect immediately
            $pdo->prepare('UPDATE teams SET password_hash = ?, password_plain = ?, locked_session_hash = NULL, device_locked_at = NULL WHERE id = ?')
                ->execute([$hash, $plain, $teamId]);
        }

        if (isset($body['members']) && is_array($body['members'])) {
            if (any_round_live()) throw new AppException('Cannot change team members while a round is live.');
            set_team_members_input_tx($pdo, $teamId, $body['members']);
        } elseif (isset($body['member_ids']) && is_array($body['member_ids'])) {
            if (any_round_live()) throw new AppException('Cannot change team members while a round is live.');
            set_team_members_tx($pdo, $teamId, $body['member_ids']);
        }
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
}

function delete_team(int $teamId): void {
    if (any_round_live()) throw new AppException('Cannot delete teams while a round is live.');
    db()->prepare('DELETE FROM teams WHERE id = ?')->execute([$teamId]);
    invalidate_leaderboard_cache();
}

function bulk_delete_teams(array $ids): int {
    if (any_round_live()) throw new AppException('Cannot delete teams while a round is live.');
    $clean = array_values(array_unique(array_filter(array_map('intval', $ids), fn($id) => $id > 0)));
    if (!$clean) throw new AppException('Select at least one team to delete.');

    $pdo = db();
    $placeholders = implode(',', array_fill(0, count($clean), '?'));
    $stmt = $pdo->prepare("DELETE FROM teams WHERE id IN ({$placeholders})");
    $stmt->execute($clean);
    invalidate_leaderboard_cache();
    return $stmt->rowCount();
}

function export_teams_backup(): array {
    $participants = array_map(
        fn($p) => [
            'student_id' => $p['student_id'],
            'name'       => $p['name'],
            'email'      => $p['email'],
            'phone'      => $p['phone'],
            'department' => $p['department'],
            'extra'      => $p['extra'],
        ],
        list_participants()
    );
    $teams = array_map(
        fn($t) => [
            'team_code'          => $t['team_code'],
            'name'               => $t['name'],
            'password_plain'     => $t['password_plain'],
            'member_student_ids' => array_map(fn($m) => $m['student_id'], $t['members']),
        ],
        list_teams()
    );
    return [
        'version'      => 1,
        'exported_at'  => date('c'),
        'settings'     => get_settings(),
        'participants' => $participants,
        'teams'        => $teams,
    ];
}

function restore_teams_backup(array $backup): array {
    if (any_round_live()) throw new AppException('Cannot restore backup while a round is live.');
    if (!isset($backup['teams']) || !is_array($backup['teams']) || !isset($backup['participants']) || !is_array($backup['participants'])) {
        throw new AppException('Invalid backup JSON file: missing teams or participants.');
    }

    $pdo = db();
    $t = now_ms();
    $pdo->beginTransaction();
    try {
        if (!empty($backup['settings']) && is_array($backup['settings'])) {
            update_settings($backup['settings']);
        }

        // Wipe test run progress, device locks, teams, and participants
        $pdo->exec('DELETE FROM captchas');
        $pdo->exec('DELETE FROM round_teams');
        $pdo->exec("UPDATE rounds SET status = 'pending', started_at = NULL, ends_at = NULL, ended_at = NULL");
        $pdo->exec('DELETE FROM teams');
        $pdo->exec('DELETE FROM participants');

        $insP = $pdo->prepare('
            INSERT INTO participants (student_id, name, email, phone, department, extra_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        ');
        $pMap = [];
        foreach ($backup['participants'] as $rawP) {
            if (!is_array($rawP)) continue;
            $v = clean_participant_input($rawP);
            $key = strtolower($v['student_id']);
            if (isset($pMap[$key])) continue;
            $insP->execute([
                $v['student_id'],
                $v['name'],
                $v['email'],
                $v['phone'],
                $v['department'],
                $v['extra_json'],
                $t,
            ]);
            $pMap[$key] = (int) $pdo->lastInsertId();
        }

        $insT = $pdo->prepare('
            INSERT INTO teams (team_code, name, password_hash, password_plain, locked_session_hash, device_locked_at, created_at)
            VALUES (?, ?, ?, ?, NULL, NULL, ?)
        ');
        $updP = $pdo->prepare('UPDATE participants SET team_id = ? WHERE id = ?');
        $restoredTeams = 0;

        foreach ($backup['teams'] as $rawT) {
            if (!is_array($rawT)) continue;
            $code = strtoupper(trim((string) ($rawT['team_code'] ?? '')));
            $name = trim((string) ($rawT['name'] ?? ''));
            $pw   = trim((string) ($rawT['password_plain'] ?? '')) ?: generate_readable_password(6);
            if ($code === '' || $name === '') {
                throw new AppException('Invalid team entry in backup file.');
            }
            $insT->execute([$code, $name, password_hash($pw, PASSWORD_DEFAULT), $pw, $t]);
            $teamId = (int) $pdo->lastInsertId();
            $restoredTeams++;

            $mIds = is_array($rawT['member_student_ids'] ?? null) ? $rawT['member_student_ids'] : [];
            foreach ($mIds as $rawSid) {
                $sid = normalize_student_id((string) $rawSid);
                $key = strtolower($sid);
                if (isset($pMap[$key])) {
                    $updP->execute([$teamId, $pMap[$key]]);
                }
            }
        }

        $pdo->commit();
        invalidate_leaderboard_cache();
        return ['ok' => true, 'teams' => $restoredTeams, 'participants' => count($pMap)];
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
}

function unlock_team_device(int $teamId): void {
    db()->prepare('UPDATE teams SET locked_session_hash = NULL, device_locked_at = NULL WHERE id = ?')->execute([$teamId]);
}

function unlock_all_team_devices(): int {
    $stmt = db()->prepare('UPDATE teams SET locked_session_hash = NULL, device_locked_at = NULL WHERE locked_session_hash IS NOT NULL');
    $stmt->execute();
    return $stmt->rowCount();
}

function secure_shuffle(array $items): array {
    $arr = array_values($items);
    for ($i = count($arr) - 1; $i > 0; $i--) {
        $j = random_int(0, $i);
        [$arr[$i], $arr[$j]] = [$arr[$j], $arr[$i]];
    }
    return $arr;
}

function generate_random_teams(int $size = 3, string $mode = 'unassigned', string $remainderRule = 'separate'): array {
    if ($size < 1 || $size > 15) throw new AppException('Team size must be between 1 and 15.');
    if (any_round_live()) throw new AppException('Cannot regroup teams while a round is live.');

    $pdo = db();
    $settings = get_settings();
    update_settings(['default_team_size' => $size]);

    $pdo->beginTransaction();
    try {
        if ($mode === 'all') {
            $nonPending = (int) $pdo->query("SELECT COUNT(*) FROM rounds WHERE status != 'pending'")->fetchColumn();
            if ($nonPending > 0) {
                throw new AppException('Reset all started/ended rounds before regrouping everyone.');
            }
            $pdo->exec('UPDATE participants SET team_id = NULL');
            $pdo->exec('DELETE FROM teams');
        }

        $pool = $pdo->query('SELECT id FROM participants WHERE team_id IS NULL')->fetchAll(PDO::FETCH_COLUMN);
        $pool = secure_shuffle(array_map('intval', $pool));
        $totalPool = count($pool);

        if ($totalPool === 0) {
            $pdo->commit();
            return ['created' => 0, 'assigned' => 0, 'topped_up' => 0, 'leftover' => 0];
        }

        $toppedUp = 0;
        // When mode is 'unassigned' and remainderRule is 'distribute', top up under-sized existing teams first
        if ($mode === 'unassigned') {
            $underTeams = $pdo->query('
                SELECT t.id, COUNT(p.id) AS cnt
                FROM teams t
                LEFT JOIN participants p ON p.team_id = t.id
                GROUP BY t.id
                HAVING cnt < ' . (int) $size . '
                ORDER BY t.id ASC
            ')->fetchAll();

            $updP = $pdo->prepare('UPDATE participants SET team_id = ? WHERE id = ?');
            foreach ($underTeams as $ut) {
                $need = $size - (int) $ut['cnt'];
                while ($need > 0 && count($pool) > 0) {
                    $pid = array_shift($pool);
                    $updP->execute([(int) $ut['id'], $pid]);
                    $toppedUp++;
                    $need--;
                }
            }
        }

        $remCount = count($pool);
        $created = 0;
        $leftover = 0;

        if ($remCount > 0) {
            $numTeams = intdiv($remCount, $size);
            $rem = $remCount % $size;

            if ($numTeams === 0) {
                $numTeams = 1;
                $leftover = $rem;
            } elseif ($rem > 0 && $remainderRule === 'separate') {
                $numTeams += 1;
                $leftover = $rem;
            }

            $buckets = array_fill(0, $numTeams, []);
            if ($remainderRule === 'distribute' && $remCount >= $size) {
                foreach ($pool as $idx => $pid) {
                    $buckets[$idx % $numTeams][] = $pid;
                }
            } else {
                foreach ($pool as $idx => $pid) {
                    $bIdx = min($numTeams - 1, intdiv($idx, $size));
                    $buckets[$bIdx][] = $pid;
                }
            }

            $insT = $pdo->prepare('
                INSERT INTO teams (team_code, name, password_hash, password_plain, created_at)
                VALUES (?, ?, ?, ?, ?)
            ');
            $updP = $pdo->prepare('UPDATE participants SET team_id = ? WHERE id = ?');
            $tNow = now_ms();

            foreach ($buckets as $group) {
                [$code, $name] = next_team_identifiers($pdo, $settings['team_prefix']);
                $plain = generate_readable_password(6);
                $hash  = password_hash($plain, PASSWORD_DEFAULT);
                $insT->execute([$code, $name, $hash, $plain, $tNow]);
                $tid = (int) $pdo->lastInsertId();
                foreach ($group as $pid) {
                    $updP->execute([$tid, $pid]);
                }
                $created++;
            }
        }

        $pdo->commit();
        return [
            'created'   => $created,
            'assigned'  => $totalPool,
            'topped_up' => $toppedUp,
            'leftover'  => $leftover,
        ];
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
}

function export_teams_credentials_csv(): string {
    $teams = list_teams();
    $esc = fn($v) => '"' . str_replace('"', '""', (string) ($v ?? '')) . '"';
    $lines = [
        implode(',', array_map($esc, ['Team ID', 'Team Name', 'Password', 'Member Count', 'Members'])),
    ];
    foreach ($teams as $t) {
        $memStr = implode('; ', array_map(fn($m) => "{$m['name']} ({$m['student_id']})", $t['members']));
        $lines[] = implode(',', array_map($esc, [
            $t['team_code'],
            $t['name'],
            $t['password_plain'] ?? '(hidden)',
            count($t['members']),
            $memStr,
        ]));
    }
    return implode("\n", $lines);
}

// ---------- Organizers (Super Admin & Moderator/Operator) ----------

function list_organizers(): array {
    $rows = db()->query('SELECT id, username, name, role, created_at FROM admins ORDER BY role ASC, name ASC')->fetchAll();
    return array_map(fn($r) => [
        'id'         => (int) $r['id'],
        'username'   => $r['username'],
        'name'       => $r['name'],
        'admin_role' => $r['role'] === 'operator' ? 'operator' : 'super',
        'created_at' => (int) $r['created_at'],
    ], $rows);
}

function create_organizer(array $body): int {
    $username = trim((string) ($body['username'] ?? ''));
    $name     = trim((string) ($body['name'] ?? ''));
    $role     = ($body['admin_role'] ?? 'operator') === 'super' ? 'super' : 'operator';
    $password = (string) ($body['password'] ?? '');

    if (!preg_match('/^[A-Za-z0-9._-]{3,32}$/', $username)) {
        throw new AppException('Username must be 3–32 characters (letters, digits, ., _, -).');
    }
    if ($name === '') throw new AppException('Display name is required.');
    if (strlen($password) < 6) throw new AppException('Password must be at least 6 characters.');

    $pdo = db();
    $chk = $pdo->prepare('SELECT id FROM admins WHERE LOWER(username) = LOWER(?)');
    $chk->execute([$username]);
    if ($chk->fetchColumn()) throw new AppException('An organizer with that username already exists.');

    $hash = password_hash($password, PASSWORD_DEFAULT);
    $pdo->prepare('INSERT INTO admins (username, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
        ->execute([$username, $name, $role, $hash, now_ms()]);
    return (int) $pdo->lastInsertId();
}

function update_organizer(int $id, array $body, int $actorId): void {
    $pdo = db();
    $stmt = $pdo->prepare('SELECT * FROM admins WHERE id = ?');
    $stmt->execute([$id]);
    $cur = $stmt->fetch();
    if (!$cur) throw new AppException('Organizer not found.', 404);

    $name = trim((string) ($body['name'] ?? $cur['name']));
    if ($name === '') throw new AppException('Display name is required.');

    $role = isset($body['admin_role'])
        ? ($body['admin_role'] === 'super' ? 'super' : 'operator')
        : $cur['role'];

    if ($cur['role'] === 'super' && $role !== 'super') {
        $superCount = (int) $pdo->query("SELECT COUNT(*) FROM admins WHERE role = 'super'")->fetchColumn();
        if ($superCount <= 1) {
            throw new AppException('Cannot demote the last remaining Super Admin.');
        }
        if ($id === $actorId) {
            throw new AppException('You cannot demote your own Super Admin account.');
        }
    }

    $pdo->prepare('UPDATE admins SET name = ?, role = ? WHERE id = ?')->execute([$name, $role, $id]);

    if (!empty($body['password'])) {
        $pw = (string) $body['password'];
        if (strlen($pw) < 6) throw new AppException('Password must be at least 6 characters.');
        $pdo->prepare('UPDATE admins SET password_hash = ? WHERE id = ?')->execute([password_hash($pw, PASSWORD_DEFAULT), $id]);
    }
}

function delete_organizer(int $id, int $actorId): void {
    if ($id === $actorId) throw new AppException('You cannot delete your own account.');
    $pdo = db();
    $stmt = $pdo->prepare('SELECT role FROM admins WHERE id = ?');
    $stmt->execute([$id]);
    $role = $stmt->fetchColumn();
    if (!$role) throw new AppException('Organizer not found.', 404);
    if ($role === 'super') {
        $superCount = (int) $pdo->query("SELECT COUNT(*) FROM admins WHERE role = 'super'")->fetchColumn();
        if ($superCount <= 1) throw new AppException('Cannot delete the last remaining Super Admin.');
    }
    $pdo->prepare('DELETE FROM admins WHERE id = ?')->execute([$id]);
}
