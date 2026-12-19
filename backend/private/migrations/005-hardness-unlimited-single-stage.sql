-- Phase 5: 5 hardness levels, unlimited round target (target = 0), and single-stage captchas
ALTER TABLE rounds
  MODIFY COLUMN difficulty ENUM('easy','medium','hard','very_hard','extreme') NOT NULL DEFAULT 'easy';

UPDATE rounds SET stages_per_captcha = 1 WHERE stages_per_captcha != 1;
