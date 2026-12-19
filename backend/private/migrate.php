<?php
// CLI migration runner: connects to DB_NAME directly (cPanel-safe) or creates it if missing (CI/local).
// Tracks applied migrations in `schema_migrations` so each file runs once.

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit('CLI only');
}

$configFile = file_exists(__DIR__ . '/config.php') ? __DIR__ . '/config.php' : __DIR__ . '/config.example.php';
require_once $configFile;

$dbName = preg_replace('/[^a-zA-Z0-9_]/', '', DB_NAME);
$options = [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION];

try {
    $dsn = sprintf('mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4', DB_HOST, DB_PORT, $dbName);
    $pdo = new PDO($dsn, DB_USER, DB_PASSWORD, $options);
} catch (PDOException $e) {
    $dsnNoDb = sprintf('mysql:host=%s;port=%s;charset=utf8mb4', DB_HOST, DB_PORT);
    $pdo = new PDO($dsnNoDb, DB_USER, DB_PASSWORD, $options);
    $pdo->exec("CREATE DATABASE IF NOT EXISTS `{$dbName}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
    $pdo->exec("USE `{$dbName}`");
}

$pdo->exec('
    CREATE TABLE IF NOT EXISTS schema_migrations (
        filename VARCHAR(120) PRIMARY KEY,
        applied_at BIGINT UNSIGNED NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
');

$applied = array_flip($pdo->query('SELECT filename FROM schema_migrations')->fetchAll(PDO::FETCH_COLUMN));

$files = glob(__DIR__ . '/migrations/*.sql');
sort($files);

$ins = $pdo->prepare('INSERT IGNORE INTO schema_migrations (filename, applied_at) VALUES (?, ?)');
foreach ($files as $file) {
    $name = basename($file);
    if (isset($applied[$name])) {
        continue;
    }
    $sql = file_get_contents($file);
    $pdo->exec($sql);
    $ins->execute([$name, (int) round(microtime(true) * 1000)]);
    echo "Applied migration: {$name}" . PHP_EOL;
}
