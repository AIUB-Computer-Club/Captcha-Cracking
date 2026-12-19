<?php
// CLI helper: php backend/private/create-admin.php <username> <password> [name] [super|operator]

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit('CLI only');
}

require_once __DIR__ . '/bootstrap.php';

$username = $argv[1] ?? '';
$password = $argv[2] ?? '';
$name = $argv[3] ?? 'Administrator';
$role = ($argv[4] ?? 'super') === 'operator' ? 'operator' : 'super';

if (!$username || !$password) {
    fwrite(STDERR, "Usage: php create-admin.php <username> <password> [name] [super|operator]\n");
    exit(1);
}

$hash = password_hash($password, PASSWORD_DEFAULT);
$stmt = db()->prepare('
    INSERT INTO admins (username, name, role, password_hash, created_at)
    VALUES (?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE name = VALUES(name), role = VALUES(role), password_hash = VALUES(password_hash)
');
$stmt->execute([$username, $name, $role, $hash, now_ms()]);
echo "Admin '{$username}' ({$role}) ready.\n";
