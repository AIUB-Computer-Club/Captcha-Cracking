<?php
$privateDir = file_exists(dirname(__DIR__) . '/private/game.php')
    ? dirname(__DIR__) . '/private'
    : dirname(__DIR__, 2) . '/private';
require_once $privateDir . '/game.php';

$admin = require_admin();
$action = $_GET['action'] ?? 'overview';

switch ($action) {
    case 'overview':
        require_method('GET');
        tick_rounds();
        $pdo = db();
        $totalParticipants = (int) $pdo->query('SELECT COUNT(*) FROM participants')->fetchColumn();
        $unassigned        = (int) $pdo->query('SELECT COUNT(*) FROM participants WHERE team_id IS NULL')->fetchColumn();
        $totalTeams        = (int) $pdo->query('SELECT COUNT(*) FROM teams')->fetchColumn();
        $lockedDevices     = (int) $pdo->query('SELECT COUNT(*) FROM teams WHERE locked_session_hash IS NOT NULL')->fetchColumn();
        json_response([
            'participants'   => $totalParticipants,
            'teams'          => $totalTeams,
            'unassigned'     => $unassigned,
            'locked_devices' => $lockedDevices,
            'rounds'         => list_rounds_with_counts(),
            'settings'       => get_settings(),
            'photo_pack'     => photo_pack_status(),
            'serverNow'      => now_ms(),
        ]);

    case 'settings':
        require_method('POST');
        require_super_admin();
        $settings = update_settings(json_input());
        json_response(['ok' => true, 'settings' => $settings]);

    // ---------- Organizers (Super Admin only) ----------
    case 'organizers':
        require_method('GET');
        require_super_admin();
        json_response(list_organizers());

    case 'organizer-create':
        require_method('POST');
        require_super_admin();
        $id = create_organizer(json_input());
        json_response(['ok' => true, 'id' => $id]);

    case 'organizer-update':
        require_method('POST');
        $su = require_super_admin();
        $body = json_input();
        update_organizer((int) ($body['id'] ?? 0), $body, $su['id']);
        json_response(['ok' => true]);

    case 'organizer-delete':
        require_method('POST');
        $su = require_super_admin();
        $body = json_input();
        delete_organizer((int) ($body['id'] ?? 0), $su['id']);
        json_response(['ok' => true]);

    // ---------- Participants ----------
    case 'participants':
        require_method('GET');
        json_response(list_participants());

    case 'participant-create':
        require_method('POST');
        require_super_admin();
        $id = create_participant(json_input());
        json_response(['ok' => true, 'id' => $id]);

    case 'participant-update':
        require_method('POST');
        require_super_admin();
        $body = json_input();
        update_participant((int) ($body['id'] ?? 0), $body);
        json_response(['ok' => true]);

    case 'participant-delete':
        require_method('POST');
        require_super_admin();
        $body = json_input();
        delete_participant((int) ($body['id'] ?? 0));
        json_response(['ok' => true]);

    case 'participants-import':
        require_method('POST');
        require_super_admin();
        $body = json_input();
        $rows = is_array($body['rows'] ?? null) ? $body['rows'] : [];
        $mode = ($body['mode'] ?? 'upsert') === 'replace' ? 'replace' : 'upsert';
        json_response(import_participants_batch($rows, $mode));

    // ---------- Teams & Device Locks ----------
    case 'teams':
        require_method('GET');
        json_response(list_teams());

    case 'team-create':
        require_method('POST');
        require_super_admin();
        $body = json_input();
        $memberIds = is_array($body['member_ids'] ?? null) ? $body['member_ids'] : [];
        $members = is_array($body['members'] ?? null) ? $body['members'] : null;
        json_response(create_team($body['name'] ?? null, $memberIds, $body['password'] ?? null, $members));

    case 'team-update':
        require_method('POST');
        $body = json_input();
        // Operators may only reset a team's lost password; structural edits require super admin
        $hasStructuralEdit = isset($body['name']) || isset($body['team_code']) || isset($body['member_ids']) || isset($body['members']);
        if ($hasStructuralEdit) {
            require_super_admin();
        }
        update_team((int) ($body['id'] ?? 0), $body);
        json_response(['ok' => true]);

    case 'team-delete':
        require_method('POST');
        require_super_admin();
        $body = json_input();
        delete_team((int) ($body['id'] ?? 0));
        json_response(['ok' => true]);

    case 'teams-delete-bulk':
        require_method('POST');
        require_super_admin();
        $body = json_input();
        $ids = is_array($body['ids'] ?? null) ? $body['ids'] : [];
        json_response(['ok' => true, 'deleted' => bulk_delete_teams($ids)]);

    case 'teams-backup-export':
        require_method('GET');
        require_super_admin();
        json_response(export_teams_backup());

    case 'teams-backup-restore':
        require_method('POST');
        require_super_admin();
        json_response(restore_teams_backup(json_input()));

    case 'teams-random':
        require_method('POST');
        require_super_admin();
        $body = json_input();
        $settings = get_settings();
        $size = (int) ($body['size'] ?? $settings['default_team_size']);
        $mode = ($body['mode'] ?? 'unassigned') === 'all' ? 'all' : 'unassigned';
        $rule = ($body['remainder_rule'] ?? 'distribute') === 'separate' ? 'separate' : 'distribute';
        json_response(generate_random_teams($size, $mode, $rule));

    case 'team-unlock':
        require_method('POST');
        $body = json_input();
        if (!empty($body['all'])) {
            $count = unlock_all_team_devices();
            json_response(['ok' => true, 'unlocked' => $count]);
        }
        unlock_team_device((int) ($body['id'] ?? 0));
        json_response(['ok' => true, 'unlocked' => 1]);

    case 'teams-export-csv':
        require_method('GET');
        csv_response('team-credentials.csv', export_teams_credentials_csv());

    // ---------- Rounds ----------
    case 'round':
        require_method('GET');
        tick_rounds();
        $no = (int) ($_GET['no'] ?? 1);
        $r = get_round($no);
        json_response([
            'round'       => $r,
            'leaderboard' => get_leaderboard($no, true),
            'serverNow'   => now_ms(),
        ]);

    case 'round-create':
        require_method('POST');
        require_super_admin();
        json_response(create_round(json_input()));

    case 'round-update':
        require_method('POST');
        require_super_admin();
        $body = json_input();
        $no = (int) ($body['no'] ?? $_GET['no'] ?? 0);
        json_response(update_round_config($no, $body));

    case 'round-delete':
        require_method('POST');
        require_super_admin();
        $body = json_input();
        delete_round((int) ($body['no'] ?? 0));
        json_response(['ok' => true]);

    case 'round-qualify':
        require_method('POST');
        require_super_admin();
        $body = json_input();
        $no = (int) ($body['no'] ?? $_GET['no'] ?? 0);
        $excluded = 0;
        $count = qualify_teams_for_round($no, $excluded);
        json_response(['ok' => true, 'count' => $count, 'excluded_empty' => $excluded]);

    case 'round-eligible':
        require_method('POST');
        require_super_admin();
        $body = json_input();
        set_team_eligible((int) ($body['no'] ?? 0), (int) ($body['team_id'] ?? 0), !empty($body['eligible']));
        json_response(['ok' => true]);

    case 'round-start':
        require_method('POST');
        require_super_admin();
        $body = json_input();
        start_round((int) ($body['no'] ?? 0));
        json_response(['ok' => true]);

    case 'round-end':
        require_method('POST');
        require_super_admin();
        $body = json_input();
        end_round((int) ($body['no'] ?? 0));
        json_response(['ok' => true]);

    case 'round-extend':
        require_method('POST');
        $body = json_input();
        extend_round((int) ($body['no'] ?? 0), (float) ($body['minutes'] ?? 1));
        json_response(['ok' => true]);

    case 'round-reset':
        require_method('POST');
        require_super_admin();
        $body = json_input();
        reset_round((int) ($body['no'] ?? 0));
        json_response(['ok' => true]);

    case 'round-export-csv':
        require_method('GET');
        $no = (int) ($_GET['no'] ?? 1);
        csv_response("round-{$no}-results.csv", export_round_csv($no));

    case 'captcha-preview':
        require_method('GET');
        $diff   = (string) ($_GET['difficulty'] ?? 'easy');
        $step   = max(1, (int) ($_GET['step'] ?? 1));
        $target = max(1, (int) ($_GET['target'] ?? 15));
        $prog   = ($_GET['progressive'] ?? '1') !== '0';
        $mode   = (string) ($_GET['mode'] ?? 'mixed');
        $stage  = max(1, (int) ($_GET['stage'] ?? 1));
        $stages = max(1, (int) ($_GET['stages'] ?? 1));
        json_response(generate_captcha($diff, $step, $target, $prog, $mode, $stage, $stages));

    default:
        throw new AppException('Unknown admin action.', 404);
}
