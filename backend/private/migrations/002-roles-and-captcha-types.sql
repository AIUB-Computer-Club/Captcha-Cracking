-- Phase 2: Two-tier organizer roles (super vs operator) + multi-type fair captcha suite

ALTER TABLE admins
  ADD COLUMN role ENUM('super','operator') NOT NULL DEFAULT 'super' AFTER name;

ALTER TABLE rounds
  ADD COLUMN captcha_mode ENUM('mixed','text','math','grid','odd','dial') NOT NULL DEFAULT 'mixed' AFTER progressive;

ALTER TABLE captchas
  ADD COLUMN type ENUM('text','math','grid','odd','dial') NOT NULL DEFAULT 'text' AFTER step_no,
  ADD COLUMN prompt VARCHAR(255) NULL AFTER type,
  ADD COLUMN meta_json TEXT NULL AFTER prompt;
