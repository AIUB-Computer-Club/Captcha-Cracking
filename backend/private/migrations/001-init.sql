-- Captcha Cracking portal — MySQL / MariaDB schema
-- Run `php backend/private/migrate.php` or import in phpMyAdmin.
-- Requires MySQL 5.7+ / MariaDB 10.3+, InnoDB, utf8mb4.
-- All *_at time columns are Unix epoch MILLISECONDS (BIGINT).

SET NAMES utf8mb4;
SET time_zone = '+06:00';

-- ---------------------------------------------------------------
-- Admins (organizers)
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS admins (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  username      VARCHAR(64)  NOT NULL,
  name          VARCHAR(120) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  created_at    BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_admins_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------
-- Teams (1 shared device per team; Team ID + Password login)
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS teams (
  id                  INT UNSIGNED NOT NULL AUTO_INCREMENT,
  team_code           VARCHAR(32)  NOT NULL,      -- e.g. CCP-01 (used to log in)
  name                VARCHAR(80)  NOT NULL,      -- e.g. Team 01
  password_hash       VARCHAR(255) NOT NULL,
  password_plain      VARCHAR(64)  NULL,          -- stored for organizer credential slip export
  locked_session_hash CHAR(64)     NULL,          -- SHA-256 of active device token (NULL = unlocked)
  device_locked_at    BIGINT UNSIGNED NULL,
  created_at          BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_teams_code (team_code),
  UNIQUE KEY uq_teams_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------
-- Participants (imported from Forminator CSV; assigned to teams)
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS participants (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  student_id VARCHAR(32)  NOT NULL,               -- e.g. 24-12345-1
  name       VARCHAR(120) NOT NULL,
  email      VARCHAR(190) NULL,
  phone      VARCHAR(32)  NULL,
  department VARCHAR(80)  NULL,
  extra_json TEXT         NULL,                   -- extra Forminator columns
  team_id    INT UNSIGNED NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_participants_student_id (student_id),
  KEY ix_participants_team (team_id),
  CONSTRAINT fk_p_team FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------
-- Rounds (dynamic; seeded with 3 configurable competition rounds)
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rounds (
  no             TINYINT UNSIGNED NOT NULL,
  name           VARCHAR(80) NOT NULL,
  difficulty     ENUM('easy','medium','hard') NOT NULL DEFAULT 'easy',
  progressive    TINYINT(1) NOT NULL DEFAULT 1,   -- 1 = Captcha #1 -> #N scales progressively
  duration_min   SMALLINT UNSIGNED NOT NULL,
  target         SMALLINT UNSIGNED NOT NULL,      -- captchas a team must solve
  max_teams      SMALLINT UNSIGNED NOT NULL DEFAULT 30,
  skip_penalty_s SMALLINT UNSIGNED NOT NULL DEFAULT 20,
  max_wrong      TINYINT UNSIGNED NOT NULL DEFAULT 4,
  lockout_s      SMALLINT UNSIGNED NOT NULL DEFAULT 30,
  qualify_top    SMALLINT UNSIGNED NOT NULL DEFAULT 20,
  status         ENUM('pending','live','ended') NOT NULL DEFAULT 'pending',
  started_at     BIGINT UNSIGNED NULL,
  ends_at        BIGINT UNSIGNED NULL,
  ended_at       BIGINT UNSIGNED NULL,
  PRIMARY KEY (no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO rounds (no, name, difficulty, progressive, duration_min, target, max_teams, skip_penalty_s, max_wrong, lockout_s, qualify_top) VALUES
  (1, 'Preliminary Team Qualifier', 'easy',   1, 20, 15, 30, 20, 4, 30, 20),
  (2, 'Team Semifinal',             'medium', 1, 30, 20, 20, 25, 4, 30, 10),
  (3, 'Team Finale',                'hard',   1, 40, 30, 10, 30, 3, 30,  3);

-- ---------------------------------------------------------------
-- Teams enrolled in each round + running totals & lockout state
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS round_teams (
  round_no          TINYINT UNSIGNED NOT NULL,
  team_id           INT UNSIGNED NOT NULL,
  solved            SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  skipped           SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  wrong             SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  lockouts          SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  locked_until      BIGINT UNSIGNED NOT NULL DEFAULT 0,
  skip_penalty_s    INT UNSIGNED NOT NULL DEFAULT 0,
  lockout_penalty_s INT UNSIGNED NOT NULL DEFAULT 0,
  last_action       ENUM('solved','skipped','locked') NULL,
  last_action_at    BIGINT UNSIGNED NULL,
  last_solved_at    BIGINT UNSIGNED NULL,
  finished_at       BIGINT UNSIGNED NULL,
  PRIMARY KEY (round_no, team_id),
  KEY ix_rt_finished (round_no, finished_at),
  CONSTRAINT fk_rt_round FOREIGN KEY (round_no) REFERENCES rounds(no) ON DELETE CASCADE,
  CONSTRAINT fk_rt_team  FOREIGN KEY (team_id)  REFERENCES teams(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------
-- Issued Captchas (server-side raster PNG; answers never sent to players)
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS captchas (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
  round_no     TINYINT UNSIGNED NOT NULL,
  team_id      INT UNSIGNED NOT NULL,
  step_no      SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  answer       VARCHAR(24) NOT NULL,
  dup_key      VARCHAR(24) NOT NULL,
  image_data   MEDIUMTEXT NOT NULL,               -- data:image/png;base64,...
  status       ENUM('active','solved','skipped','void') NOT NULL DEFAULT 'active',
  wrong_streak TINYINT UNSIGNED NOT NULL DEFAULT 0,
  issued_at    BIGINT UNSIGNED NOT NULL,
  resolved_at  BIGINT UNSIGNED NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_global_dup (dup_key),             -- guarantees global uniqueness across the event
  KEY ix_active_team (round_no, team_id, status),
  CONSTRAINT fk_c_round FOREIGN KEY (round_no) REFERENCES rounds(no) ON DELETE CASCADE,
  CONSTRAINT fk_c_team  FOREIGN KEY (team_id)  REFERENCES teams(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS settings (
  `key`   VARCHAR(64) NOT NULL,
  `value` VARCHAR(255) NOT NULL,
  PRIMARY KEY (`key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO settings (`key`, `value`) VALUES
  ('default_team_size', '3'),
  ('team_prefix', 'CCP-');

-- Default admin account: admin / admin123 — CHANGE IT after first login.
INSERT IGNORE INTO admins (username, name, password_hash, created_at)
VALUES ('admin', 'Administrator', '$2y$10$G0H2wQuRaX/y.Y7KC223QeMbZ3Yp.EHVkFsyX0S1CU7j21VbQem62', UNIX_TIMESTAMP() * 1000);
