<?php
$privateDir = file_exists(dirname(__DIR__) . '/private/game.php')
    ? dirname(__DIR__) . '/private'
    : dirname(__DIR__, 2) . '/private';
require_once $privateDir . '/game.php';

$team = require_team();
if (PHP_SAPI !== 'cli' && session_status() === PHP_SESSION_ACTIVE) {
    session_write_close();
}
$action = $_GET['action'] ?? 'state';

switch ($action) {
    case 'state':
        require_method('GET');
        $knownCaptchaId = max(0, (int) ($_GET['known_captcha_id'] ?? 0));
        $includeTeam    = ($_GET['known_team'] ?? '0') !== '1';
        json_response(get_team_play_state($team['id'], $knownCaptchaId, $includeTeam));

    case 'submit':
        require_method('POST');
        $body = json_input();
        $captchaId = (int) ($body['captcha_id'] ?? 0);
        $answer    = (string) ($body['answer'] ?? '');
        json_response(submit_team_answer($team['id'], $captchaId, $answer));

    case 'skip':
        require_method('POST');
        $body = json_input();
        $captchaId = (int) ($body['captcha_id'] ?? 0);
        json_response(skip_team_captcha($team['id'], $captchaId));

    default:
        throw new AppException('Unknown play action.', 404);
}
