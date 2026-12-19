<?php
// Shared setup for every API endpoint and CLI tool. Direct HTTP access to private/ is denied.

$configFile = file_exists(__DIR__ . '/config.php') ? __DIR__ . '/config.php' : __DIR__ . '/config.example.php';
require_once $configFile;

const APP_TIMEZONE = 'Asia/Dhaka';
date_default_timezone_set(APP_TIMEZONE);
const SESSION_LIFETIME_SECONDS = 12 * 3600; // 12 hours
const DEVICE_COOKIE_NAME = 'ccp_device_token';

class AppException extends RuntimeException {
    public int $httpStatus;
    public function __construct(string $message, int $httpStatus = 400) {
        parent::__construct($message);
        $this->httpStatus = $httpStatus;
    }
}

if (PHP_SAPI !== 'cli') {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
    header('X-Content-Type-Options: nosniff');
    header('X-Frame-Options: DENY');
    header('Referrer-Policy: same-origin');

    set_exception_handler(function (Throwable $error) {
        if ($error instanceof AppException) {
            if (!headers_sent()) {
                http_response_code($error->httpStatus);
                header('Content-Type: application/json; charset=utf-8');
            }
            echo json_encode(['ok' => false, 'error' => $error->getMessage()], JSON_UNESCAPED_UNICODE);
            exit;
        }
        error_log('[captcha_cracking] ' . $error->getMessage() . ' in ' . $error->getFile() . ':' . $error->getLine());
        if (!headers_sent()) {
            http_response_code(500);
            header('Content-Type: application/json; charset=utf-8');
        }
        echo json_encode(['ok' => false, 'error' => 'Internal server error.'], JSON_UNESCAPED_UNICODE);
        exit;
    });

    // Store sessions in private/data/sessions so shared hosting cleaners don't expire logins mid-event
    $sessionDir = __DIR__ . '/data/sessions';
    if (!is_dir($sessionDir)) {
        @mkdir($sessionDir, 0700, true);
    }
    if (is_dir($sessionDir) && is_writable($sessionDir)) {
        session_save_path($sessionDir);
    }
    ini_set('session.gc_maxlifetime', (string) SESSION_LIFETIME_SECONDS);
    ini_set('session.cookie_lifetime', (string) SESSION_LIFETIME_SECONDS);

    $isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (($_SERVER['SERVER_PORT'] ?? '') === '443')
        || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');

    if (session_status() === PHP_SESSION_NONE) {
        session_start([
            'cookie_lifetime' => SESSION_LIFETIME_SECONDS,
            'cookie_httponly' => true,
            'cookie_secure'   => $isHttps,
            'cookie_samesite' => 'Lax',
        ]);
    }
}

function db(): PDO {
    static $pdo = null;
    if ($pdo !== null) return $pdo;

    $dsn = sprintf('mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4', DB_HOST, DB_PORT, DB_NAME);
    $options = [
        PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES   => false,
    ];

    $pdo = new PDO($dsn, DB_USER, DB_PASSWORD, $options);
    return $pdo;
}

function now_ms(): int {
    return (int) round(microtime(true) * 1000);
}

function json_input(): array {
    $raw = file_get_contents('php://input');
    if (!$raw) return [];
    $data = json_decode($raw, true);
    return is_array($data) ? $data : [];
}

function json_response(array $data, int $status = 200): void {
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

function csv_response(string $filename, string $csv): void {
    header('Content-Type: text/csv; charset=utf-8');
    header('Content-Disposition: attachment; filename="' . addslashes($filename) . '"');
    echo $csv;
    exit;
}

function get_device_token(): ?string {
    $tok = $_COOKIE[DEVICE_COOKIE_NAME] ?? ($_SESSION['auth']['device_token'] ?? null);
    return (is_string($tok) && strlen($tok) >= 32) ? $tok : null;
}

function set_device_cookie(string $token): void {
    if (PHP_SAPI === 'cli') return;
    $isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (($_SERVER['SERVER_PORT'] ?? '') === '443')
        || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
    setcookie(DEVICE_COOKIE_NAME, $token, [
        'expires'  => time() + SESSION_LIFETIME_SECONDS,
        'path'     => '/',
        'secure'   => $isHttps,
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
}

function require_method(string ...$methods): string {
    $m = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
    if (!in_array($m, $methods, true)) {
        throw new AppException('Method not allowed.', 405);
    }
    return $m;
}

function current_auth(): ?array {
    $auth = $_SESSION['auth'] ?? null;
    if (!is_array($auth) || empty($auth['role'])) return null;

    if ($auth['role'] === 'admin') {
        $stmt = db()->prepare('SELECT id, username, name, role FROM admins WHERE id = ?');
        $stmt->execute([(int) $auth['id']]);
        $row = $stmt->fetch();
        if (!$row) {
            unset($_SESSION['auth']);
            return null;
        }
        return [
            'id'         => (int) $row['id'],
            'username'   => $row['username'],
            'name'       => $row['name'],
            'role'       => 'admin',
            'admin_role' => $row['role'] === 'operator' ? 'operator' : 'super',
        ];
    }

    if ($auth['role'] === 'team') {
        $stmt = db()->prepare('SELECT id, team_code, name, locked_session_hash FROM teams WHERE id = ?');
        $stmt->execute([(int) $auth['id']]);
        $team = $stmt->fetch();
        $devToken = $auth['device_token'] ?? get_device_token();
        if (
            !$team ||
            empty($team['locked_session_hash']) ||
            !$devToken ||
            !hash_equals($team['locked_session_hash'], hash('sha256', $devToken))
        ) {
            unset($_SESSION['auth']);
            return null;
        }
        return [
            'id'        => (int) $team['id'],
            'team_code' => $team['team_code'],
            'name'      => $team['name'],
            'role'      => 'team',
        ];
    }

    return null;
}

function require_admin(): array {
    $u = current_auth();
    if (!$u) throw new AppException('Please log in.', 401);
    if ($u['role'] !== 'admin') throw new AppException('Organizer permission required.', 403);
    return $u;
}

function require_super_admin(): array {
    $u = require_admin();
    if (($u['admin_role'] ?? 'super') !== 'super') {
        throw new AppException('Super Admin permission required for this action.', 403);
    }
    return $u;
}

function require_team(): array {
    $u = current_auth();
    if (!$u) throw new AppException('Team session expired or unlocked by organizer. Please log in again.', 401);
    if ($u['role'] !== 'team') throw new AppException('Team login required.', 403);
    return $u;
}

function require_any_auth(): array {
    $u = current_auth();
    if (!$u) throw new AppException('Please log in.', 401);
    return $u;
}
