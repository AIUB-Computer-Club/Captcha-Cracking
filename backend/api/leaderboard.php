<?php
$privateDir = file_exists(dirname(__DIR__) . '/private/game.php')
    ? dirname(__DIR__) . '/private'
    : dirname(__DIR__, 2) . '/private';
require_once $privateDir . '/game.php';

require_method('GET');
$user = require_any_auth();
if (PHP_SAPI !== 'cli' && session_status() === PHP_SESSION_ACTIVE) {
    session_write_close();
}
tick_rounds();

$no = (int) ($_GET['no'] ?? 1);
$r = get_round($no);

if ($r['status'] === 'pending') {
    json_response([
        'round' => ['no' => $r['no'], 'name' => $r['name'], 'status' => $r['status'], 'target' => $r['target']],
        'rows'  => [],
    ]);
}

json_response([
    'round' => ['no' => $r['no'], 'name' => $r['name'], 'status' => $r['status'], 'target' => $r['target']],
    'rows'  => get_leaderboard($no, $user['role'] === 'admin'),
]);
