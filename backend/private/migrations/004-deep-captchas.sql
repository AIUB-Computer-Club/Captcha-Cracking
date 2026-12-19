-- Phase 3: 9-type hardcore real-world captcha suite + multi-stage chaining

ALTER TABLE rounds
  MODIFY COLUMN captcha_mode ENUM('mixed','text','math','grid','photo','odd','dial','slider','sequence','sum') NOT NULL DEFAULT 'mixed',
  ADD COLUMN stages_per_captcha TINYINT UNSIGNED NOT NULL DEFAULT 1 AFTER captcha_mode;

UPDATE rounds SET stages_per_captcha = 2 WHERE no IN (2, 3) AND status = 'pending';

ALTER TABLE captchas
  MODIFY COLUMN answer VARCHAR(255) NOT NULL,
  MODIFY COLUMN dup_key VARCHAR(64) NOT NULL,
  MODIFY COLUMN type ENUM('text','math','grid','photo','odd','dial','slider','sequence','sum') NOT NULL DEFAULT 'text',
  ADD COLUMN stage_no TINYINT UNSIGNED NOT NULL DEFAULT 1 AFTER step_no,
  ADD COLUMN total_stages TINYINT UNSIGNED NOT NULL DEFAULT 1 AFTER stage_no;
