<?php
$privateDir = file_exists(dirname(__DIR__) . '/private/game.php')
    ? dirname(__DIR__) . '/private'
    : dirname(__DIR__, 2) . '/private';
require_once $privateDir . '/game.php';

$action = $_GET['action'] ?? 'me';

// IP + identifier rate limiter for login attempts (avoids blocking an entire shared-NAT lab IP)
function check_login_rate_limit(string $privateDir, string $identifier = ''): string {
    $ip = $_SERVER['REMOTE_ADDR'] ?? '0.0.0.0';
    $dir = $privateDir . '/data/ratelimit';
    if (!is_dir($dir)) {
        @mkdir($dir, 0700, true);
    }
    $key = strtolower(trim($identifier));
    $file = $dir . '/' . md5($ip . '|' . $key) . '.json';
    $now = time();
    $attempts = [];
    if (is_file($file)) {
        $decoded = json_decode((string) @file_get_contents($file), true);
        if (is_array($decoded)) {
            $attempts = array_values(array_filter($decoded, fn($ts) => is_int($ts) && ($now - $ts) < 600));
        }
    }
    if (count($attempts) >= 15) {
        throw new AppException('Too many failed login attempts for this account. Please wait a few minutes.', 429);
    }
    return $file;
}

function record_login_failure(string $file): void {
    $now = time();
    $attempts = [];
    if (is_file($file)) {
        $decoded = json_decode((string) @file_get_contents($file), true);
        if (is_array($decoded)) {
            $attempts = array_values(array_filter($decoded, fn($ts) => is_int($ts) && ($now - $ts) < 600));
        }
    }
    $attempts[] = $now;
    @file_put_contents($file, json_encode($attempts));
}

switch ($action) {
    case 'me':
        require_method('GET');
        json_response(['ok' => true, 'user' => current_auth()]);

    case 'team-login':
        require_method('POST');
        $body = json_input();
        $identifier = trim((string) ($body['team_code'] ?? $body['identifier'] ?? ''));
        $password   = (string) ($body['password'] ?? '');
        $rlFile = check_login_rate_limit($privateDir, 'team:' . $identifier);

        if ($identifier === '' || $password === '') {
            throw new AppException('Enter your Team ID and Password.');
        }

        $pdo = db();
        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare('SELECT * FROM teams WHERE LOWER(team_code) = LOWER(?) OR LOWER(name) = LOWER(?) LIMIT 1 FOR UPDATE');
            $stmt->execute([$identifier, $identifier]);
            $team = $stmt->fetch();

            if (!$team || !password_verify($password, $team['password_hash'])) {
                $pdo->rollBack();
                record_login_failure($rlFile);
                throw new AppException('Wrong Team ID or Password.', 401);
            }

            $existingToken = get_device_token();
            $lockedHash = $team['locked_session_hash'];

            if (!empty($lockedHash)) {
                // Allow re-login ONLY if this exact browser already holds the matching device token cookie
                if (!$existingToken || !hash_equals($lockedHash, hash('sha256', $existingToken))) {
                    $pdo->rollBack();
                    throw new AppException(
                        'This team is already logged in on another device. Ask an organizer to unlock your team device if you need to switch.',
                        423
                    );
                }
                $deviceToken = $existingToken;
            } else {
                $deviceToken = bin2hex(random_bytes(32));
                $newHash = hash('sha256', $deviceToken);
                $pdo->prepare('UPDATE teams SET locked_session_hash = ?, device_locked_at = ? WHERE id = ?')
                    ->execute([$newHash, now_ms(), (int) $team['id']]);
            }
            $pdo->commit();
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }

        if (session_status() === PHP_SESSION_ACTIVE) {
            session_regenerate_id(true);
        }
        set_device_cookie($deviceToken);

        $user = [
            'id'        => (int) $team['id'],
            'team_code' => $team['team_code'],
            'name'      => $team['name'],
            'role'      => 'team',
        ];
        $_SESSION['auth'] = array_merge($user, ['device_token' => $deviceToken]);
        @unlink($rlFile);
        json_response(['ok' => true, 'user' => $user]);

    case 'admin-login':
        require_method('POST');
        $body = json_input();
        $username = trim((string) ($body['username'] ?? ''));
        $password = (string) ($body['password'] ?? '');
        $rlFile = check_login_rate_limit($privateDir, 'admin:' . $username);

        if ($username === '' || $password === '') {
            throw new AppException('Enter organizer username and password.');
        }

        $stmt = db()->prepare('SELECT * FROM admins WHERE LOWER(username) = LOWER(?) LIMIT 1');
        $stmt->execute([$username]);
        $admin = $stmt->fetch();

        if (!$admin || !password_verify($password, $admin['password_hash'])) {
            record_login_failure($rlFile);
            throw new AppException('Wrong organizer username or password.', 401);
        }

        if (session_status() === PHP_SESSION_ACTIVE) {
            session_regenerate_id(true);
        }
        $user = [
            'id'         => (int) $admin['id'],
            'username'   => $admin['username'],
            'name'       => $admin['name'],
            'role'       => 'admin',
            'admin_role' => ($admin['role'] ?? 'super') === 'operator' ? 'operator' : 'super',
        ];
        $_SESSION['auth'] = $user;
        @unlink($rlFile);
        json_response(['ok' => true, 'user' => $user]);

    case 'logout':
        require_method('POST');
        unset($_SESSION['auth']);
        json_response(['ok' => true]);

    case 'password':
        require_method('POST');
        $admin = require_admin();
        $body = json_input();
        $current = (string) ($body['current'] ?? '');
        $next    = (string) ($body['next'] ?? '');

        if (strlen($next) < 6) {
            throw new AppException('New password must be at least 6 characters.');
        }
        $stmt = db()->prepare('SELECT password_hash FROM admins WHERE id = ?');
        $stmt->execute([$admin['id']]);
        $hash = $stmt->fetchColumn();
        if (!$hash || !password_verify($current, (string) $hash)) {
            throw new AppException('Current password is incorrect.');
        }
        $newHash = password_hash($next, PASSWORD_DEFAULT);
        db()->prepare('UPDATE admins SET password_hash = ? WHERE id = ?')->execute([$newHash, $admin['id']]);
        json_response(['ok' => true]);

    default:
        throw new AppException('Unknown auth action.', 404);
}
