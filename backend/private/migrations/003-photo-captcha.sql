-- Photo Grid captcha type (real photos from the COCO pack)

ALTER TABLE rounds
  MODIFY COLUMN captcha_mode ENUM('mixed','text','math','grid','photo','odd','dial') NOT NULL DEFAULT 'mixed';

ALTER TABLE captchas
  MODIFY COLUMN type ENUM('text','math','grid','photo','odd','dial') NOT NULL DEFAULT 'text';
