<?php
// Multi-Type Progressive Server-Side Raster Captcha Engine (PHP GD).
// Supports 5 fair-play challenge types inspired by neal.fun/not-a-robot:
//   - text : Distorted character recognition (progressive length, tilt, wave)
//   - math : Distorted visual arithmetic expression
//   - grid : 3x3 visual tile selection ("Select all tiles with ...")
//   - odd  : 3x2 visual outlier detection ("Click the odd one out")
//   - dial : Orientation alignment ("Rotate the pointer straight UP")
//
// All images are flattened raster PNGs (zero inspectable SVG paths).

const CAPTCHA_TYPES = ['text', 'grid', 'photo', 'slider', 'math', 'sequence', 'odd', 'sum', 'dial'];
const CAPTCHA_MODES = ['mixed', 'text', 'math', 'grid', 'photo', 'odd', 'dial', 'slider', 'sequence', 'sum'];

function captcha_glyphs(): array {
    static $glyphs = null;
    if ($glyphs === null) {
        $raw = file_get_contents(__DIR__ . '/glyphs.json');
        $glyphs = json_decode($raw, true);
        if (!is_array($glyphs)) {
            throw new RuntimeException('Failed to load glyphs.json');
        }
    }
    return $glyphs;
}

function captcha_lerp(float $a, float $b, float $t): float {
    return $a + ($b - $a) * $t;
}

function rand_float(float $min, float $max): float {
    return $min + (mt_rand() / mt_getrandmax()) * ($max - $min);
}

// ---------- Photo pack (real photos from COCO, built by scripts/build-photo-pack.mjs) ----------

function photo_pack_dir(): string {
    $env = getenv('CAPTCHA_PHOTO_DIR');
    return rtrim($env ?: (__DIR__ . '/data/photos'), '/\\');
}

// Returns the validated manifest, or null when the pack is not installed (photo captchas are then skipped).
function photo_pack(): ?array {
    static $pack = false;
    if ($pack !== false) return $pack;
    $pack = null;

    $file = photo_pack_dir() . '/manifest.json';
    if (!is_file($file)) return null;
    $m = json_decode((string) file_get_contents($file), true);
    if (!is_array($m) || empty($m['categories']) || empty($m['negatives'])) return null;

    $usable = [];
    foreach ($m['categories'] as $cat => $files) {
        if (is_array($files) && count($files) >= 8) $usable[$cat] = array_values($files);
    }
    if (count($usable) < 3 || count($m['negatives']) < 16) return null;

    $m['categories'] = $usable;
    $m['hard_negatives'] = is_array($m['hard_negatives'] ?? null) ? $m['hard_negatives'] : [];
    $pack = $m;
    return $pack;
}

function photo_pack_status(): array {
    $p = photo_pack();
    if (!$p) return ['available' => false, 'categories' => 0, 'images' => 0];
    $images = count($p['negatives']);
    foreach ($p['categories'] as $files) $images += count($files);
    return ['available' => true, 'categories' => count($p['categories']), 'images' => $images];
}

// The type cycle used by 'mixed' rounds. Photo is only included while the pack is installed,
// so every team still gets the same schedule at any given moment.
function captcha_cycle(): array {
    $types = CAPTCHA_TYPES;
    if (!photo_pack()) $types = array_values(array_diff($types, ['photo']));
    return $types;
}

function captcha_type_for_step(string $mode, int $step, int $stage = 1, int $totalStages = 1): string {
    if ($mode === 'photo' && !photo_pack()) return 'grid';
    if ($mode !== 'mixed' && in_array($mode, CAPTCHA_MODES, true)) {
        return $mode;
    }
    $cycle = captcha_cycle();
    $slot = ($step - 1) * max(1, $totalStages) + ($stage - 1);
    return $cycle[$slot % count($cycle)];
}

function captcha_spec(string $difficulty, int $step = 1, int $target = 15, bool $progressive = true): array {
    $safeUpper = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    $mixed     = 'ABCDEFGHJKLMNPQRSTUVWXYZabdefghjkmnpqrstuvwxyz23456789';
    $confusing = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz0123456789';

    $den = $target > 1 ? ($target - 1) : 25;
    $p = $progressive ? max(0.0, min(1.0, ($step - 1) / $den)) : 0.5;

    switch ($difficulty) {
        case 'extreme':
            return [
                'difficulty'    => 'extreme',
                'progress'      => $p,
                'chars'         => $confusing,
                'caseSensitive' => true,
                'length'        => (int) round(captcha_lerp(10, 12, $p)),
                'rotate'        => captcha_lerp(38, 52, $p),
                'skew'          => captcha_lerp(25, 36, $p),
                'scaleMin'      => 0.66,
                'scaleMax'      => 1.32,
                'overlap'       => captcha_lerp(0.34, 0.44, $p),
                'jitterY'       => captcha_lerp(15, 20, $p),
                'lines'         => (int) round(captcha_lerp(9, 12, $p)),
                'occluders'     => (int) round(captcha_lerp(3, 4, $p)),
                'dots'          => (int) round(captcha_lerp(280, 380, $p)),
                'decoys'        => (int) round(captcha_lerp(10, 14, $p)),
                'hollow'        => captcha_lerp(0.30, 0.48, $p),
                'waveAmp'       => captcha_lerp(7.5, 11.5, $p),
                'palette'       => 'similar',
                'dialTol'       => (int) round(captcha_lerp(3, 2, $p)),
            ];
        case 'very_hard':
            return [
                'difficulty'    => 'very_hard',
                'progress'      => $p,
                'chars'         => $confusing,
                'caseSensitive' => true,
                'length'        => (int) round(captcha_lerp(9, 11, $p)),
                'rotate'        => captcha_lerp(34, 48, $p),
                'skew'          => captcha_lerp(22, 32, $p),
                'scaleMin'      => 0.68,
                'scaleMax'      => 1.28,
                'overlap'       => captcha_lerp(0.30, 0.40, $p),
                'jitterY'       => captcha_lerp(13, 18, $p),
                'lines'         => (int) round(captcha_lerp(8, 11, $p)),
                'occluders'     => (int) round(captcha_lerp(2, 4, $p)),
                'dots'          => (int) round(captcha_lerp(220, 320, $p)),
                'decoys'        => (int) round(captcha_lerp(8, 12, $p)),
                'hollow'        => captcha_lerp(0.24, 0.40, $p),
                'waveAmp'       => captcha_lerp(6.8, 10.6, $p),
                'palette'       => 'similar',
                'dialTol'       => (int) round(captcha_lerp(4, 3, $p)),
            ];
        case 'hard':
            return [
                'difficulty'    => 'hard',
                'progress'      => $p,
                'chars'         => $confusing,
                'caseSensitive' => true,
                'length'        => (int) round(captcha_lerp(8, 10, $p)),
                'rotate'        => captcha_lerp(30, 44, $p),
                'skew'          => captcha_lerp(18, 28, $p),
                'scaleMin'      => 0.72,
                'scaleMax'      => 1.26,
                'overlap'       => captcha_lerp(0.26, 0.36, $p),
                'jitterY'       => captcha_lerp(12, 17, $p),
                'lines'         => (int) round(captcha_lerp(7, 10, $p)),
                'occluders'     => (int) round(captcha_lerp(2, 3, $p)),
                'dots'          => (int) round(captcha_lerp(170, 260, $p)),
                'decoys'        => (int) round(captcha_lerp(6, 10, $p)),
                'hollow'        => captcha_lerp(0.18, 0.34, $p),
                'waveAmp'       => captcha_lerp(6.0, 10.0, $p),
                'palette'       => 'similar',
                'dialTol'       => (int) round(captcha_lerp(6, 4, $p)),
            ];
        case 'medium':
            return [
                'difficulty'    => 'medium',
                'progress'      => $p,
                'chars'         => $mixed,
                'caseSensitive' => false,
                'length'        => (int) round(captcha_lerp(7, 8, $p)),
                'rotate'        => captcha_lerp(22, 34, $p),
                'skew'          => captcha_lerp(12, 20, $p),
                'scaleMin'      => 0.80,
                'scaleMax'      => 1.20,
                'overlap'       => captcha_lerp(0.20, 0.30, $p),
                'jitterY'       => captcha_lerp(9, 14, $p),
                'lines'         => (int) round(captcha_lerp(5, 7, $p)),
                'occluders'     => (int) round(captcha_lerp(1, 2, $p)),
                'dots'          => (int) round(captcha_lerp(95, 170, $p)),
                'decoys'        => (int) round(captcha_lerp(4, 7, $p)),
                'hollow'        => captcha_lerp(0.08, 0.22, $p),
                'waveAmp'       => captcha_lerp(4.2, 7.2, $p),
                'palette'       => 'mixed',
                'dialTol'       => (int) round(captcha_lerp(8, 5, $p)),
            ];
        case 'easy':
        default:
            return [
                'difficulty'    => 'easy',
                'progress'      => $p,
                'chars'         => $safeUpper,
                'caseSensitive' => false,
                'length'        => (int) round(captcha_lerp(6, 7, $p)),
                'rotate'        => captcha_lerp(12, 24, $p),
                'skew'          => captcha_lerp(6, 13, $p),
                'scaleMin'      => 0.88,
                'scaleMax'      => 1.12,
                'overlap'       => captcha_lerp(0.10, 0.20, $p),
                'jitterY'       => captcha_lerp(5, 10, $p),
                'lines'         => (int) round(captcha_lerp(3, 5, $p)),
                'occluders'     => 1,
                'dots'          => (int) round(captcha_lerp(45, 95, $p)),
                'decoys'        => (int) round(captcha_lerp(1, 3, $p)),
                'hollow'        => 0.0,
                'waveAmp'       => captcha_lerp(2.2, 4.6, $p),
                'palette'       => 'dark',
                'dialTol'       => (int) round(captcha_lerp(11, 8, $p)),
            ];
    }
}

function normalize_captcha_answer(string $difficulty, string $text): string {
    $clean = preg_replace('/\s+/', '', $text);
    return in_array($difficulty, ['hard', 'very_hard', 'extreme'], true) ? $clean : strtolower($clean);
}

function random_captcha_text(array $spec): string {
    $chars = $spec['chars'];
    $maxIdx = strlen($chars) - 1;
    $len = $spec['length'];
    $out = '';
    for ($i = 0; $i < $len; $i++) {
        $out .= $chars[random_int(0, $maxIdx)];
    }
    return $out;
}

function hsl_to_rgb(float $h, float $s, float $l): array {
    $h = fmod($h, 360.0);
    if ($h < 0) $h += 360.0;
    $s /= 100.0;
    $l /= 100.0;
    $c = (1.0 - abs(2.0 * $l - 1.0)) * $s;
    $x = $c * (1.0 - abs(fmod($h / 60.0, 2.0) - 1.0));
    $m = $l - $c / 2.0;
    if ($h < 60)      [$r, $g, $b] = [$c, $x, 0];
    elseif ($h < 120) [$r, $g, $b] = [$x, $c, 0];
    elseif ($h < 180) [$r, $g, $b] = [0, $c, $x];
    elseif ($h < 240) [$r, $g, $b] = [0, $x, $c];
    elseif ($h < 300) [$r, $g, $b] = [$x, 0, $c];
    else              [$r, $g, $b] = [$c, 0, $x];
    return [
        (int) round(($r + $m) * 255),
        (int) round(($g + $m) * 255),
        (int) round(($b + $m) * 255),
    ];
}

function glyph_contours(string $ch, float $size, array $xf): array {
    $glyphs = captcha_glyphs();
    $g = $glyphs[$ch] ?? $glyphs['A'];
    $k0 = $size / 100.0;
    [$x1, $y1, $x2, $y2] = $g['b'];
    $ox = (($x1 + $x2) / 2.0) * $k0;
    $oy = (($y1 + $y2) / 2.0) * $k0;

    $cx = $xf['cx'];
    $cy = $xf['cy'];
    $sx = $xf['sx'];
    $sy = $xf['sy'];
    $r = deg2rad($xf['rot']);
    $k = tan(deg2rad($xf['skew']));
    $cos = cos($r);
    $sin = sin($r);

    $tf = function (float $x, float $y) use ($k0, $ox, $oy, $sx, $sy, $k, $cos, $sin, $cx, $cy): array {
        $X = ($x * $k0 - $ox) * $sx;
        $Y = ($y * $k0 - $oy) * $sy;
        $X += $k * $Y;
        return [
            $cx + $X * $cos - $Y * $sin,
            $cy + $X * $sin + $Y * $cos,
        ];
    };

    $contours = [];
    $curr = [];
    $px = 0.0;
    $py = 0.0;

    foreach ($g['c'] as $cmd) {
        $op = $cmd[0];
        if ($op === 'M') {
            if (count($curr) >= 3) $contours[] = $curr;
            $pt = $tf($cmd[1], $cmd[2]);
            $curr = [$pt];
            [$px, $py] = $pt;
        } elseif ($op === 'L') {
            $pt = $tf($cmd[1], $cmd[2]);
            $curr[] = $pt;
            [$px, $py] = $pt;
        } elseif ($op === 'Q') {
            $c1 = $tf($cmd[1], $cmd[2]);
            $p2 = $tf($cmd[3], $cmd[4]);
            $steps = 6;
            for ($s = 1; $s <= $steps; $s++) {
                $t = $s / $steps;
                $mt = 1.0 - $t;
                $curr[] = [
                    $mt * $mt * $px + 2 * $mt * $t * $c1[0] + $t * $t * $p2[0],
                    $mt * $mt * $py + 2 * $mt * $t * $c1[1] + $t * $t * $p2[1],
                ];
            }
            [$px, $py] = $p2;
        } elseif ($op === 'C') {
            $c1 = $tf($cmd[1], $cmd[2]);
            $c2 = $tf($cmd[3], $cmd[4]);
            $p2 = $tf($cmd[5], $cmd[6]);
            $steps = 7;
            for ($s = 1; $s <= $steps; $s++) {
                $t = $s / $steps;
                $mt = 1.0 - $t;
                $curr[] = [
                    $mt * $mt * $mt * $px + 3 * $mt * $mt * $t * $c1[0] + 3 * $mt * $t * $t * $c2[0] + $t * $t * $t * $p2[0],
                    $mt * $mt * $mt * $py + 3 * $mt * $mt * $t * $c1[1] + 3 * $mt * $t * $t * $c2[1] + $t * $t * $t * $p2[1],
                ];
            }
            [$px, $py] = $p2;
        } elseif ($op === 'Z') {
            if (count($curr) >= 3) $contours[] = $curr;
            $curr = [];
        }
    }
    if (count($curr) >= 3) $contours[] = $curr;

    return [
        'contours' => $contours,
        'width'    => ($x2 - $x1) * $k0 * $sx,
        'height'   => ($y2 - $y1) * $k0 * $sy,
    ];
}

function gd_fill_even_odd($im, array $contours, int $color, int $W, int $H): void {
    $minY = $H;
    $maxY = 0;
    foreach ($contours as $poly) {
        foreach ($poly as $pt) {
            if ($pt[1] < $minY) $minY = (int) floor($pt[1]);
            if ($pt[1] > $maxY) $maxY = (int) ceil($pt[1]);
        }
    }
    $minY = max(0, $minY);
    $maxY = min($H - 1, $maxY);

    for ($y = $minY; $y <= $maxY; $y++) {
        $scanY = $y + 0.5;
        $nodes = [];
        foreach ($contours as $poly) {
            $n = count($poly);
            $j = $n - 1;
            for ($i = 0; $i < $n; $i++) {
                $yi = $poly[$i][1];
                $yj = $poly[$j][1];
                if (($yi < $scanY && $yj >= $scanY) || ($yj < $scanY && $yi >= $scanY)) {
                    $xi = $poly[$i][0];
                    $xj = $poly[$j][0];
                    $nodes[] = $xi + ($scanY - $yi) / ($yj - $yi) * ($xj - $xi);
                }
                $j = $i;
            }
        }
        sort($nodes);
        $cnt = count($nodes);
        for ($i = 0; $i + 1 < $cnt; $i += 2) {
            $xStart = max(0, (int) round($nodes[$i]));
            $xEnd   = min($W - 1, (int) round($nodes[$i + 1]));
            if ($xEnd >= $xStart) imageline($im, $xStart, $y, $xEnd, $y, $color);
        }
    }
}

function gd_stroke_contours($im, array $contours, int $color, int $thickness): void {
    imagesetthickness($im, max(1, $thickness));
    foreach ($contours as $poly) {
        $n = count($poly);
        for ($i = 0; $i < $n; $i++) {
            $a = $poly[$i];
            $b = $poly[($i + 1) % $n];
            imageline($im, (int) round($a[0]), (int) round($a[1]), (int) round($b[0]), (int) round($b[1]), $color);
        }
    }
    imagesetthickness($im, 1);
}

function gd_draw_bezier($im, float $x0, float $x1, int $H, int $color, int $thickness): void {
    imagesetthickness($im, max(1, $thickness));
    $y0 = rand_float(10, $H - 10);
    $y1 = rand_float(10, $H - 10);
    $y2 = rand_float(10, $H - 10);
    $y3 = rand_float(10, $H - 10);
    $cx1 = rand_float(70, 165);
    $cx2 = rand_float(205, 305);

    $px = $x0;
    $py = $y0;
    $steps = 24;
    for ($s = 1; $s <= $steps; $s++) {
        $t = $s / $steps;
        $mt = 1.0 - $t;
        $nx = $mt * $mt * $mt * $x0 + 3 * $mt * $mt * $t * $cx1 + 3 * $mt * $t * $t * $cx2 + $t * $t * $t * $x1;
        $ny = $mt * $mt * $mt * $y0 + 3 * $mt * $mt * $t * $y1 + 3 * $mt * $t * $t * $y2 + $t * $t * $t * $y3;
        imageline($im, (int) round($px), (int) round($py), (int) round($nx), (int) round($ny), $color);
        $px = $nx;
        $py = $ny;
    }
    imagesetthickness($im, 1);
}

function gd_warp_and_encode($im, int $W, int $H, array $bg0, float $waveAmp): string {
    $warped = imagecreatetruecolor($W, $H);
    $bgFill = imagecolorallocate($warped, $bg0[0], $bg0[1], $bg0[2]);
    imagefilledrectangle($warped, 0, 0, $W - 1, $H - 1, $bgFill);

    $ampX   = $waveAmp;
    $ampY   = $waveAmp * 0.65;
    $perX   = rand_float(14.0, 22.0);
    $perY   = rand_float(22.0, 34.0);
    $phaseX = rand_float(0, M_PI * 2);
    $phaseY = rand_float(0, M_PI * 2);

    for ($y = 0; $y < $H; $y++) {
        $shiftX = $ampX * sin($y / $perX + $phaseX);
        for ($x = 0; $x < $W; $x++) {
            $sx = (int) round($x + $shiftX);
            $sy = (int) round($y + $ampY * sin($x / $perY + $phaseY));
            if ($sx >= 0 && $sx < $W && $sy >= 0 && $sy < $H) {
                imagesetpixel($warped, $x, $y, imagecolorat($im, $sx, $sy));
            }
        }
    }

    ob_start();
    imagepng($warped, null, 6);
    $png = ob_get_clean();
    unset($im, $warped);
    return 'data:image/png;base64,' . base64_encode($png);
}

function render_text_or_math_png(string $text, array $spec, bool $isMath = false): string {
    $W = 380;
    $H = 130;
    $fontSize = $isMath ? 62.0 : 76.0;

    $im = imagecreatetruecolor($W, $H);
    imagealphablending($im, true);

    $hue = rand_float(0, 360);
    if ($spec['palette'] === 'dark') {
        $bg0 = [244, 239, 225];
        $bg1 = [232, 225, 206];
        $pickText = fn() => hsl_to_rgb(rand_float(0, 360), 48, rand_float(16, 28));
        $pickNoise = fn() => hsl_to_rgb(rand_float(0, 360), 36, rand_float(38, 56));
    } elseif ($spec['palette'] === 'mixed') {
        $bg0 = hsl_to_rgb($hue, 35, 92);
        $bg1 = hsl_to_rgb($hue + 55, 35, 84);
        $pickText = fn() => hsl_to_rgb(rand_float(0, 360), 62, rand_float(20, 38));
        $pickNoise = fn() => hsl_to_rgb(rand_float(0, 360), 55, rand_float(32, 58));
    } else {
        $bg0 = hsl_to_rgb($hue, 32, 88);
        $bg1 = hsl_to_rgb($hue + 28, 42, 77);
        $pickText = fn() => hsl_to_rgb($hue + rand_float(-32, 32), 56, rand_float(18, 36));
        $pickNoise = fn() => hsl_to_rgb($hue + rand_float(-36, 36), 52, rand_float(24, 48));
    }

    for ($y = 0; $y < $H; $y++) {
        $t = $y / max(1, $H - 1);
        $col = imagecolorallocate(
            $im,
            (int) round(captcha_lerp($bg0[0], $bg1[0], $t)),
            (int) round(captcha_lerp($bg0[1], $bg1[1], $t)),
            (int) round(captcha_lerp($bg0[2], $bg1[2], $t))
        );
        imageline($im, 0, $y, $W - 1, $y, $col);
    }

    if ($spec['palette'] !== 'dark') {
        for ($i = 0; $i < 3; $i++) {
            [$r, $g, $b] = $pickNoise();
            gd_draw_bezier($im, -15, $W + 15, $H, imagecolorallocatealpha($im, $r, $g, $b, 102), random_int(12, 24));
        }
    }

    if (!$isMath) {
        $chars = $spec['chars'];
        $maxIdx = strlen($chars) - 1;
        for ($i = 0; $i < $spec['decoys']; $i++) {
            $ch = $chars[random_int(0, $maxIdx)];
            $decoy = glyph_contours($ch, $fontSize * rand_float(0.42, 0.68), [
                'cx' => rand_float(18, $W - 18), 'cy' => rand_float(20, $H - 20),
                'rot' => rand_float(-55, 55), 'skew' => rand_float(-20, 20), 'sx' => 1.0, 'sy' => 1.0,
            ]);
            [$r, $g, $b] = $pickText();
            gd_fill_even_odd($im, $decoy['contours'], imagecolorallocatealpha($im, $r, $g, $b, random_int(84, 105)), $W, $H);
        }
    }

    for ($i = 0; $i < $spec['dots']; $i++) {
        [$r, $g, $b] = $pickNoise();
        $diam = random_int(2, 5);
        imagefilledellipse($im, random_int(0, $W - 1), random_int(0, $H - 1), $diam, $diam, imagecolorallocatealpha($im, $r, $g, $b, random_int(30, 80)));
    }

    $underLines = (int) ceil($spec['lines'] / 2);
    for ($i = 0; $i < $underLines; $i++) {
        [$r, $g, $b] = $pickNoise();
        gd_draw_bezier($im, 0, $W, $H, imagecolorallocate($im, $r, $g, $b), random_int(1, 2));
    }

    $tokens = str_split($text);
    $glyphs = captcha_glyphs();
    $measured = [];
    foreach ($tokens as $ch) {
        $isOp = in_array($ch, ['+', '-', 'x', '=', '?', '(', ')'], true);
        $rotLim = $isMath ? ($isOp ? 8 : $spec['rotate'] * 0.50) : $spec['rotate'];
        $skewLim = $isMath ? $spec['skew'] * 0.45 : $spec['skew'];
        $s = $isMath ? 1.0 : rand_float($spec['scaleMin'], $spec['scaleMax']);
        $xf = [
            'cx' => 0.0, 'cy' => 0.0,
            'rot' => rand_float(-$rotLim, $rotLim),
            'skew' => rand_float(-$skewLim, $skewLim),
            'sx' => $s * rand_float(0.92, 1.08),
            'sy' => $s * rand_float(0.92, 1.08),
        ];
        if (isset($glyphs[$ch])) {
            $m = glyph_contours($ch, $fontSize, $xf);
            $w = $m['width'];
            $h = $m['height'];
        } else {
            $w = $ch === ' ' ? 14.0 : (in_array($ch, ['(', ')'], true) ? 20.0 : 28.0);
            $h = 34.0;
        }
        $measured[] = ['ch' => $ch, 'xf' => $xf, 'w' => $w, 'h' => $h];
    }

    $overlap = $isMath ? 0.04 : $spec['overlap'];
    $totalW = 0.0;
    $maxH = 1.0;
    foreach ($measured as $m) {
        $totalW += $m['w'] * (1.0 - $overlap);
        if ($m['h'] > $maxH) $maxH = $m['h'];
    }
    $fit = min(($W * 0.84) / max(1.0, $totalW), ($H * 0.64) / $maxH);
    $x = ($W - $totalW * $fit) / 2.0;

    foreach ($measured as $m) {
        $adv = $m['w'] * (1.0 - $overlap) * $fit;
        $cx = $x + $adv / 2.0;
        $x += $adv;
        $cy = $H / 2.0 + rand_float(-($isMath ? 5 : $spec['jitterY']), ($isMath ? 5 : $spec['jitterY']));
        [$r, $gr, $b] = $pickText();
        $col = imagecolorallocate($im, $r, $gr, $b);

        if (isset($glyphs[$m['ch']])) {
            $xf = $m['xf'];
            $xf['cx'] = $cx;
            $xf['cy'] = $cy;
            $xf['sx'] *= $fit;
            $xf['sy'] *= $fit;
            $g = glyph_contours($m['ch'], $fontSize, $xf);
            if (!$isMath && $spec['hollow'] > 0 && rand_float(0, 1) < $spec['hollow']) {
                gd_stroke_contours($im, $g['contours'], $col, (int) round(2.4 * $fit + 0.8));
            } else {
                gd_fill_even_odd($im, $g['contours'], $col, $W, $H);
            }
        } elseif ($m['ch'] !== ' ') {
            // Draw arithmetic operators (+, -, =) cleanly with thick lines
            $sz = 12 * $fit;
            imagesetthickness($im, max(3, (int) round(5 * $fit)));
            if ($m['ch'] === '+') {
                imageline($im, (int) ($cx - $sz), (int) $cy, (int) ($cx + $sz), (int) $cy, $col);
                imageline($im, (int) $cx, (int) ($cy - $sz), (int) $cx, (int) ($cy + $sz), $col);
            } elseif ($m['ch'] === '-') {
                imageline($im, (int) ($cx - $sz), (int) $cy, (int) ($cx + $sz), (int) $cy, $col);
            } elseif ($m['ch'] === '=') {
                imageline($im, (int) ($cx - $sz), (int) ($cy - 5), (int) ($cx + $sz), (int) ($cy - 5), $col);
                imageline($im, (int) ($cx - $sz), (int) ($cy + 5), (int) ($cx + $sz), (int) ($cy + 5), $col);
            } elseif ($m['ch'] === '(') {
                imagearc($im, (int) ($cx + 7 * $fit), (int) $cy, (int) (18 * $fit), (int) (40 * $fit), 105, 255, $col);
            } elseif ($m['ch'] === ')') {
                imagearc($im, (int) ($cx - 7 * $fit), (int) $cy, (int) (18 * $fit), (int) (40 * $fit), 285, 75, $col);
            }
            imagesetthickness($im, 1);
        }
    }

    $overLines = (int) floor($spec['lines'] / 2);
    for ($i = 0; $i < $overLines; $i++) {
        [$r, $g, $b] = $pickNoise();
        gd_draw_bezier($im, 0, $W, $H, imagecolorallocate($im, $r, $g, $b), random_int(1, 2));
    }

    return gd_warp_and_encode($im, $W, $H, $bg0, $isMath ? max(1.8, $spec['waveAmp'] * 0.65) : $spec['waveAmp']);
}

// ---------- Procedural Shape Drawing for Grid / Odd-One-Out / Dial ----------

function shape_polygon_points(string $shape, float $cx, float $cy, float $r, float $rotDeg): array {
    $rad = deg2rad($rotDeg);
    $pts = [];
    if ($shape === 'star') {
        for ($i = 0; $i < 10; $i++) {
            $ang = $rad + $i * (M_PI / 5) - M_PI / 2;
            $radLen = ($i % 2 === 0) ? $r : $r * 0.44;
            $pts[] = [$cx + cos($ang) * $radLen, $cy + sin($ang) * $radLen];
        }
    } elseif ($shape === 'triangle') {
        for ($i = 0; $i < 3; $i++) {
            $ang = $rad + $i * (2 * M_PI / 3) - M_PI / 2;
            $pts[] = [$cx + cos($ang) * $r, $cy + sin($ang) * $r];
        }
    } elseif ($shape === 'square') {
        for ($i = 0; $i < 4; $i++) {
            $ang = $rad + $i * (M_PI / 2) + M_PI / 4;
            $pts[] = [$cx + cos($ang) * $r, $cy + sin($ang) * $r];
        }
    } elseif ($shape === 'hexagon') {
        for ($i = 0; $i < 6; $i++) {
            $ang = $rad + $i * (M_PI / 3);
            $pts[] = [$cx + cos($ang) * $r, $cy + sin($ang) * $r];
        }
    } elseif ($shape === 'arrow') {
        // Pointing UP at rotDeg = 0
        $base = [
            [0, -$r],
            [$r * 0.72, -$r * 0.15],
            [$r * 0.30, -$r * 0.15],
            [$r * 0.30, $r * 0.92],
            [-$r * 0.30, $r * 0.92],
            [-$r * 0.30, -$r * 0.15],
            [-$r * 0.72, -$r * 0.15],
        ];
        $cos = cos($rad);
        $sin = sin($rad);
        foreach ($base as [$bx, $by]) {
            $pts[] = [$cx + $bx * $cos - $by * $sin, $cy + $bx * $sin + $by * $cos];
        }
    }
    return $pts;
}

function gd_draw_shape($im, string $shape, float $cx, float $cy, float $r, float $rotDeg, int $color, int $W, int $H, bool $hollow = false): void {
    if ($shape === 'circle') {
        if ($hollow) {
            imagesetthickness($im, 4);
            imageellipse($im, (int) $cx, (int) $cy, (int) ($r * 1.8), (int) ($r * 1.8), $color);
            imagesetthickness($im, 1);
        } else {
            imagefilledellipse($im, (int) $cx, (int) $cy, (int) ($r * 1.8), (int) ($r * 1.8), $color);
        }
        return;
    }
    $pts = shape_polygon_points($shape, $cx, $cy, $r, $rotDeg);
    if ($hollow) {
        gd_stroke_contours($im, [$pts], $color, 4);
    } else {
        gd_fill_even_odd($im, [$pts], $color, $W, $H);
    }
}

// Draws small clean glyph string (e.g. "12" or "-4") centered at ($cx, $cy) on any GD image
function gd_draw_glyph_str($im, string $str, float $cx, float $cy, float $fontSize, int $color, int $W, int $H, float $maxRot = 12.0): void {
    $glyphs = captcha_glyphs();
    $tokens = str_split($str);
    $measured = [];
    foreach ($tokens as $ch) {
        $xf = ['cx' => 0.0, 'cy' => 0.0, 'rot' => rand_float(-$maxRot, $maxRot), 'skew' => rand_float(-6, 6), 'sx' => 1.0, 'sy' => 1.0];
        if (isset($glyphs[$ch])) {
            $m = glyph_contours($ch, $fontSize, $xf);
            $measured[] = ['ch' => $ch, 'xf' => $xf, 'w' => $m['width'], 'h' => $m['height']];
        } else {
            $measured[] = ['ch' => $ch, 'xf' => $xf, 'w' => 16.0, 'h' => 20.0];
        }
    }
    $totalW = array_sum(array_column($measured, 'w')) + max(0, count($measured) - 1) * 3.0;
    $x = $cx - $totalW / 2.0;
    foreach ($measured as $m) {
        $gx = $x + $m['w'] / 2.0;
        $x += $m['w'] + 3.0;
        if (isset($glyphs[$m['ch']])) {
            $xf = $m['xf'];
            $xf['cx'] = $gx;
            $xf['cy'] = $cy;
            $g = glyph_contours($m['ch'], $fontSize, $xf);
            gd_fill_even_odd($im, $g['contours'], $color, $W, $H);
        } else {
            imagesetthickness($im, 3);
            $sz = max(5, (int) round($fontSize * 0.16));
            if ($m['ch'] === '+') {
                imageline($im, (int) ($gx - $sz), (int) $cy, (int) ($gx + $sz), (int) $cy, $color);
                imageline($im, (int) $gx, (int) ($cy - $sz), (int) $gx, (int) ($cy + $sz), $color);
            } elseif ($m['ch'] === '-') {
                imageline($im, (int) ($gx - $sz), (int) $cy, (int) ($gx + $sz), (int) $cy, $color);
            } elseif ($m['ch'] === '=') {
                imageline($im, (int) ($gx - $sz), (int) ($cy - 3), (int) ($gx + $sz), (int) ($cy - 3), $color);
                imageline($im, (int) ($gx - $sz), (int) ($cy + 3), (int) ($gx + $sz), (int) ($cy + 3), $color);
            }
            imagesetthickness($im, 1);
        }
    }
}

function generate_math_captcha(array $spec): array {
    $d = $spec['difficulty'];
    if ($d === 'easy') {
        $a = random_int(6, 16);
        $b = random_int(3, 9);
        $c = random_int(7, 29);
        $op = random_int(0, 1) ? '+' : '-';
        $ans = $op === '+' ? ($a * $b + $c) : ($a * $b - $c);
        $expr = "{$a}x{$b} {$op} {$c}";
        $img = render_text_or_math_png($expr, $spec, true);
        $prompt = 'Solve the distorted math expression';
    } elseif ($d === 'medium') {
        $a = random_int(7, 19);
        $b = random_int(5, 16);
        $c = random_int(3, 8);
        $e = random_int(11, 39);
        $op = random_int(0, 1) ? '+' : '-';
        $ans = $op === '+' ? (($a + $b) * $c + $e) : (($a + $b) * $c - $e);
        $expr = "({$a}+{$b})x{$c}{$op}{$e}";
        $img = render_text_or_math_png($expr, $spec, true);
        $prompt = 'Solve the bracketed math expression';
    } else {
        // Hard: 2-line Visual Symbol Algebra
        $vals = range(3, 14);
        shuffle($vals);
        [$vS, $vT, $vQ] = array_slice($vals, 0, 3);
        $k = random_int(2, 7);
        $op = random_int(0, 1) ? '+' : '-';
        $ans = $op === '+' ? ($vS * $vT + $vQ * $k) : ($vS * $vT - $vQ * $k);

        $W = 380;
        $H = 170;
        $im = imagecreatetruecolor($W, $H);
        $hue = rand_float(0, 360);
        $bg0 = hsl_to_rgb($hue, 30, 89);
        $bg1 = hsl_to_rgb($hue + 35, 38, 79);
        for ($y = 0; $y < $H; $y++) {
            $t = $y / ($H - 1);
            imageline($im, 0, $y, $W - 1, $y, imagecolorallocate(
                $im,
                (int) round(captcha_lerp($bg0[0], $bg1[0], $t)),
                (int) round(captcha_lerp($bg0[1], $bg1[1], $t)),
                (int) round(captcha_lerp($bg0[2], $bg1[2], $t))
            ));
        }
        for ($i = 0; $i < 130; $i++) {
            [$nr, $ng, $nb] = hsl_to_rgb($hue + rand_float(-40, 40), 48, rand_float(28, 52));
            imagefilledellipse($im, random_int(0, $W - 1), random_int(0, $H - 1), random_int(2, 4), random_int(2, 4), imagecolorallocatealpha($im, $nr, $ng, $nb, 55));
        }
        for ($i = 0; $i < 4; $i++) {
            [$nr, $ng, $nb] = hsl_to_rgb($hue + rand_float(-35, 35), 45, rand_float(30, 50));
            gd_draw_bezier($im, 0, $W, $H, imagecolorallocate($im, $nr, $ng, $nb), 1);
        }

        $ink = imagecolorallocate($im, 25, 28, 36);
        $cStar = imagecolorallocate($im, 180, 75, 20);
        $cTri  = imagecolorallocate($im, 20, 115, 145);
        $cSq   = imagecolorallocate($im, 125, 45, 165);

        // Line 1: symbol definitions
        gd_draw_shape($im, 'star', 34, 42, 17, rand_float(-15, 15), $cStar, $W, $H);
        gd_draw_glyph_str($im, "={$vS}", 76, 42, 34, $ink, $W, $H, 8);
        gd_draw_shape($im, 'triangle', 155, 42, 17, rand_float(-15, 15), $cTri, $W, $H);
        gd_draw_glyph_str($im, "={$vT}", 198, 42, 34, $ink, $W, $H, 8);
        gd_draw_shape($im, 'square', 278, 42, 16, rand_float(-15, 15), $cSq, $W, $H);
        gd_draw_glyph_str($im, "={$vQ}", 322, 42, 34, $ink, $W, $H, 8);

        imageline($im, 20, 78, $W - 20, 78, imagecolorallocatealpha($im, 40, 40, 40, 80));

        // Line 2: equation
        gd_draw_shape($im, 'star', 48, 122, 20, rand_float(-18, 18), $cStar, $W, $H);
        gd_draw_glyph_str($im, 'x', 96, 122, 38, $ink, $W, $H, 10);
        gd_draw_shape($im, 'triangle', 142, 122, 20, rand_float(-18, 18), $cTri, $W, $H);
        gd_draw_glyph_str($im, $op, 192, 122, 40, $ink, $W, $H, 6);
        gd_draw_shape($im, 'square', 240, 122, 19, rand_float(-18, 18), $cSq, $W, $H);
        gd_draw_glyph_str($im, "x{$k}=?", 312, 122, 38, $ink, $W, $H, 10);

        $img = gd_warp_and_encode($im, $W, $H, $bg0, max(1.8, $spec['waveAmp'] * 0.42));
        $prompt = 'Substitute the shape values and compute the result';
    }

    return [
        'type'          => 'math',
        'text'          => (string) $ans,
        'dup_key'       => 'math:' . bin2hex(random_bytes(8)),
        'prompt'        => $prompt,
        'image'         => $img,
        'meta'          => ['expr_hint' => 'Enter the integer result'],
        'caseSensitive' => false,
    ];
}

function draw_orbit_dots($im, float $cx, float $cy, float $ringR, int $dotCount, int $color, float $offsetAngle = 0.0): void {
    for ($i = 0; $i < $dotCount; $i++) {
        $ang = deg2rad($offsetAngle + $i * (360.0 / max(1, $dotCount)));
        $dx = (int) round($cx + cos($ang) * $ringR);
        $dy = (int) round($cy + sin($ang) * $ringR);
        imagefilledellipse($im, $dx, $dy, 7, 7, $color);
    }
}

function generate_grid_captcha(array $spec): array {
    $d = $spec['difficulty'];
    $shapes = ['star', 'triangle', 'square', 'hexagon', 'circle', 'arrow'];
    $labels = [
        'star' => 'Star', 'triangle' => 'Triangle', 'square' => 'Square',
        'hexagon' => 'Hexagon', 'circle' => 'Circle', 'arrow' => 'Arrow',
    ];

    if ($d === 'easy') {
        $cols = 3;
        $tileSize = 116;
        $total = 9;
        $targetCount = random_int(3, 5);
        $indices = range(0, 8);
        shuffle($indices);
        $correctIdx = array_slice($indices, 0, $targetCount);
        sort($correctIdx);
        $correctSet = array_flip($correctIdx);

        $variant = random_int(0, 1); // 0: hollow <shape>, 1: arrow pointing <dir>
        if ($variant === 1) {
            $dirs = ['UP' => 0, 'RIGHT' => 90, 'DOWN' => 180, 'LEFT' => 270];
            $dirKeys = array_keys($dirs);
            $targetDir = $dirKeys[random_int(0, 3)];
            $otherDirs = array_values(array_diff($dirKeys, [$targetDir]));
            $prompt = "Select all Arrows pointing {$targetDir}";
        } else {
            $targetShape = $shapes[random_int(0, count($shapes) - 1)];
            $otherShapes = array_values(array_filter($shapes, fn($s) => $s !== $targetShape));
            $prompt = "Select all HOLLOW {$labels[$targetShape]}s (not filled)";
        }

        $W = $tileSize * $cols;
        $im = imagecreatetruecolor($W, $W);
        imagefilledrectangle($im, 0, 0, $W - 1, $W - 1, imagecolorallocate($im, 238, 235, 224));

        for ($idx = 0; $idx < $total; $idx++) {
            $x0 = ($idx % $cols) * $tileSize;
            $y0 = intdiv($idx, $cols) * $tileSize;
            $hue = rand_float(0, 360);
            [$br, $bgc, $bb] = hsl_to_rgb($hue, 26, 88);
            imagefilledrectangle($im, $x0 + 2, $y0 + 2, $x0 + $tileSize - 3, $y0 + $tileSize - 3, imagecolorallocate($im, $br, $bgc, $bb));
            for ($k = 0; $k < 25; $k++) {
                [$nr, $ng, $nb] = hsl_to_rgb($hue + rand_float(-40, 40), 40, rand_float(45, 70));
                imagefilledellipse($im, random_int($x0 + 4, $x0 + $tileSize - 4), random_int($y0 + 4, $y0 + $tileSize - 4), 3, 3, imagecolorallocate($im, $nr, $ng, $nb));
            }
            [$sr, $sg, $sb] = hsl_to_rgb($hue + rand_float(120, 240), 58, rand_float(22, 36));
            $scol = imagecolorallocate($im, $sr, $sg, $sb);
            $isMatch = isset($correctSet[$idx]);

            if ($variant === 1) {
                $rot = $isMatch ? $dirs[$targetDir] : $dirs[$otherDirs[random_int(0, 2)]];
                gd_draw_shape($im, 'arrow', $x0 + $tileSize / 2, $y0 + $tileSize / 2, 32, (float) $rot, $scol, $W, $W, random_int(0, 1) === 1);
            } else {
                if ($isMatch) {
                    $sh = $targetShape;
                    $hollow = true;
                } elseif (random_int(0, 1) === 1) {
                    // Trap: filled target shape
                    $sh = $targetShape;
                    $hollow = false;
                } else {
                    $sh = $otherShapes[random_int(0, count($otherShapes) - 1)];
                    $hollow = random_int(0, 1) === 1;
                }
                $rot = $sh === 'arrow' ? random_int(0, 3) * 90.0 : rand_float(-35, 35);
                gd_draw_shape($im, $sh, $x0 + $tileSize / 2, $y0 + $tileSize / 2, 31, $rot, $scol, $W, $W, $hollow);
            }
        }
    } elseif ($d === 'medium') {
        // Medium 4x4: dual-shape compound rule
        $cols = 4;
        $tileSize = 90;
        $total = 16;
        $targetShape = $shapes[random_int(0, count($shapes) - 1)];
        $otherShapes = array_values(array_filter($shapes, fn($s) => $s !== $targetShape));
        $targetCount = random_int(4, 6);
        $indices = range(0, 15);
        shuffle($indices);
        $correctIdx = array_slice($indices, 0, $targetCount);
        sort($correctIdx);
        $correctSet = array_flip($correctIdx);
        $prompt = "Select all tiles with EXACTLY 2 shapes where at least one is a {$labels[$targetShape]}";

        $W = $tileSize * $cols;
        $im = imagecreatetruecolor($W, $W);
        imagefilledrectangle($im, 0, 0, $W - 1, $W - 1, imagecolorallocate($im, 238, 235, 224));

        for ($idx = 0; $idx < $total; $idx++) {
            $x0 = ($idx % $cols) * $tileSize;
            $y0 = intdiv($idx, $cols) * $tileSize;
            $hue = rand_float(0, 360);
            [$br, $bgc, $bb] = hsl_to_rgb($hue, 26, 88);
            imagefilledrectangle($im, $x0 + 2, $y0 + 2, $x0 + $tileSize - 3, $y0 + $tileSize - 3, imagecolorallocate($im, $br, $bgc, $bb));
            for ($k = 0; $k < 22; $k++) {
                [$nr, $ng, $nb] = hsl_to_rgb($hue + rand_float(-40, 40), 40, rand_float(45, 70));
                imagefilledellipse($im, random_int($x0 + 4, $x0 + $tileSize - 4), random_int($y0 + 4, $y0 + $tileSize - 4), 3, 3, imagecolorallocate($im, $nr, $ng, $nb));
            }
            [$sr, $sg, $sb] = hsl_to_rgb($hue + rand_float(120, 240), 58, rand_float(22, 36));
            $scol = imagecolorallocate($im, $sr, $sg, $sb);
            [$sr2, $sg2, $sb2] = hsl_to_rgb($hue + rand_float(60, 300), 62, rand_float(22, 36));
            $scol2 = imagecolorallocate($im, $sr2, $sg2, $sb2);

            if (isset($correctSet[$idx])) {
                $s1 = $targetShape;
                $s2 = $otherShapes[random_int(0, count($otherShapes) - 1)];
                if (random_int(0, 1)) [$s1, $s2] = [$s2, $s1];
                gd_draw_shape($im, $s1, $x0 + 27, $y0 + 45, 17, rand_float(-30, 30), $scol, $W, $W, false);
                gd_draw_shape($im, $s2, $x0 + 63, $y0 + 45, 17, rand_float(-30, 30), $scol2, $W, $W, random_int(0, 1) === 1);
            } elseif (random_int(0, 1) === 0) {
                // Trap: 1 target shape only
                gd_draw_shape($im, $targetShape, $x0 + 45, $y0 + 45, 24, rand_float(-30, 30), $scol, $W, $W, false);
            } else {
                // Trap: 2 non-target shapes
                $s1 = $otherShapes[random_int(0, count($otherShapes) - 1)];
                $s2 = $otherShapes[random_int(0, count($otherShapes) - 1)];
                gd_draw_shape($im, $s1, $x0 + 27, $y0 + 45, 17, rand_float(-30, 30), $scol, $W, $W, false);
                gd_draw_shape($im, $s2, $x0 + 63, $y0 + 45, 17, rand_float(-30, 30), $scol2, $W, $W, false);
            }
        }
    } else {
        // Hard 4x4: relational rule (dot count === polygon sides)
        $cols = 4;
        $tileSize = 90;
        $total = 16;
        $polySides = ['triangle' => 3, 'square' => 4, 'star' => 5, 'hexagon' => 6];
        $polyKeys = array_keys($polySides);
        $targetCount = random_int(4, 7);
        $indices = range(0, 15);
        shuffle($indices);
        $correctIdx = array_slice($indices, 0, $targetCount);
        sort($correctIdx);
        $correctSet = array_flip($correctIdx);
        $prompt = "Select all tiles where DOT COUNT equals the shape's SIDES (Star = 5)";

        $W = $tileSize * $cols;
        $im = imagecreatetruecolor($W, $W);
        imagefilledrectangle($im, 0, 0, $W - 1, $W - 1, imagecolorallocate($im, 238, 235, 224));

        for ($idx = 0; $idx < $total; $idx++) {
            $x0 = ($idx % $cols) * $tileSize;
            $y0 = intdiv($idx, $cols) * $tileSize;
            $hue = rand_float(0, 360);
            [$br, $bgc, $bb] = hsl_to_rgb($hue, 24, 88);
            imagefilledrectangle($im, $x0 + 2, $y0 + 2, $x0 + $tileSize - 3, $y0 + $tileSize - 3, imagecolorallocate($im, $br, $bgc, $bb));

            $sh = $polyKeys[random_int(0, count($polyKeys) - 1)];
            $sides = $polySides[$sh];
            $dots = isset($correctSet[$idx]) ? $sides : ($sides + (random_int(0, 1) ? 1 : -1));
            if ($dots < 2) $dots = 2;

            [$sr, $sg, $sb] = hsl_to_rgb($hue + 170, 58, 28);
            $scol = imagecolorallocate($im, $sr, $sg, $sb);
            $dotCol = imagecolorallocate($im, 20, 22, 28);
            gd_draw_shape($im, $sh, $x0 + 45, $y0 + 45, 19, rand_float(-20, 20), $scol, $W, $W, false);
            draw_orbit_dots($im, $x0 + 45, $y0 + 45, 33, $dots, $dotCol, rand_float(0, 360));
        }
    }

    $imgData = gd_warp_and_encode($im, $W, $W, [238, 235, 224], max(1.0, $spec['waveAmp'] * 0.32));
    return [
        'type'          => 'grid',
        'text'          => implode(',', $correctIdx),
        'dup_key'       => 'grid:' . bin2hex(random_bytes(8)),
        'prompt'        => $prompt,
        'image'         => $imgData,
        'meta'          => ['cols' => $cols, 'rows' => $cols, 'count' => $total],
        'caseSensitive' => false,
    ];
}

function generate_photo_captcha(array $spec): array {
    $pack = photo_pack();
    if (!$pack) return generate_grid_captcha($spec);

    $d = $spec['difficulty'];
    $cols = $d === 'easy' ? 3 : 4;
    $total = $cols * $cols;
    $cats = array_keys($pack['categories']);
    $target = $cats[random_int(0, count($cats) - 1)];

    $matches = $cols === 4 ? random_int(4, 8) : random_int(3, 5);
    $hardRatio = match ($d) {
        'easy'      => 0.25,
        'medium'    => 0.55,
        'hard'      => 0.80,
        'very_hard' => 0.88,
        default     => 0.94,
    };
    $cropRange = match ($d) {
        'easy'      => [0.72, 0.95],
        'medium'    => [0.62, 0.88],
        'hard'      => [0.52, 0.80],
        'very_hard' => [0.48, 0.75],
        default     => [0.44, 0.68],
    };

    $posPool = $pack['categories'][$target];
    $hardPool = array_values(array_unique($pack['hard_negatives'][$target] ?? []));
    $plainPool = $pack['negatives'];
    shuffle($posPool);
    shuffle($hardPool);
    shuffle($plainPool);

    $matches = min($matches, count($posPool));
    $negCount = $total - $matches;
    $hardCount = min(count($hardPool), (int) round($negCount * $hardRatio));
    $neg = array_merge(array_slice($hardPool, 0, $hardCount), array_slice($plainPool, 0, $negCount - $hardCount));
    if ($matches < 3 || count($neg) < $negCount) return generate_grid_captcha($spec);

    $tiles = [];
    foreach (array_slice($posPool, 0, $matches) as $f) $tiles[] = ['file' => $f, 'pos' => true];
    foreach ($neg as $f) $tiles[] = ['file' => $f, 'pos' => false];
    shuffle($tiles);

    $cell = intdiv(360, $cols);
    $W = $cell * $cols;
    $canvas = imagecreatetruecolor($W, $W);
    imagefilledrectangle($canvas, 0, 0, $W - 1, $W - 1, imagecolorallocate($canvas, 28, 32, 40));

    $correct = [];
    foreach ($tiles as $i => $t) {
        $tile = photo_tile_image($t['file'], $cell - 4, $d !== 'easy', $cropRange);
        if (!$tile) {
            unset($canvas);
            return generate_grid_captcha($spec);
        }
        imagecopy($canvas, $tile, ($i % $cols) * $cell + 2, intdiv($i, $cols) * $cell + 2, 0, 0, $cell - 4, $cell - 4);
        unset($tile);
        if ($t['pos']) $correct[] = $i;
    }
    sort($correct);

    ob_start();
    imagejpeg($canvas, null, 72);
    $jpg = ob_get_clean();
    unset($canvas);

    $article = in_array($target[0], ['a', 'e', 'i', 'o', 'u'], true) ? 'an' : 'a';
    return [
        'type'          => 'photo',
        'text'          => implode(',', $correct),
        'dup_key'       => 'photo:' . bin2hex(random_bytes(8)),
        'prompt'        => "Select all images with {$article} {$target}",
        'image'         => 'data:image/jpeg;base64,' . base64_encode($jpg),
        'meta'          => ['cols' => $cols, 'rows' => $cols, 'count' => $total],
        'caseSensitive' => false,
    ];
}

// Loads one pack photo as a unique instance: random crop, mirror, brightness/colour shift and light noise.
function photo_tile_image(string $file, int $size, bool $noisy, array $cropRange = [0.75, 1.0]) {
    $path = photo_pack_dir() . '/images/' . basename($file);
    $src = is_file($path) ? @imagecreatefromjpeg($path) : false;
    if (!$src) return null;

    $sw = imagesx($src);
    $sh = imagesy($src);
    $crop = max(16, (int) round(min($sw, $sh) * rand_float($cropRange[0], $cropRange[1])));
    $cx = random_int(0, max(0, $sw - $crop));
    $cy = random_int(0, max(0, $sh - $crop));

    $tile = imagecreatetruecolor($size, $size);
    imagecopyresampled($tile, $src, 0, 0, $cx, $cy, $size, $size, $crop, $crop);
    unset($src);

    if (random_int(0, 1)) imageflip($tile, IMG_FLIP_HORIZONTAL);
    imagefilter($tile, IMG_FILTER_BRIGHTNESS, random_int(-18, 18));
    imagefilter($tile, IMG_FILTER_CONTRAST, random_int(-12, 12));
    imagefilter($tile, IMG_FILTER_COLORIZE, random_int(-14, 14), random_int(-14, 14), random_int(-14, 14));

    $dots = $noisy ? 140 : 50;
    for ($i = 0; $i < $dots; $i++) {
        $col = imagecolorallocatealpha($tile, random_int(0, 255), random_int(0, 255), random_int(0, 255), random_int(60, 100));
        imagefilledellipse($tile, random_int(0, $size - 1), random_int(0, $size - 1), random_int(2, 4), random_int(2, 4), $col);
    }
    return $tile;
}

function generate_odd_captcha(array $spec): array {
    $d = $spec['difficulty'];
    if ($d === 'easy') {
        $cols = 3;
        $rows = 3;
        $tileW = 116;
        $tileH = 116;
        $total = 9;
        $oddIdx = random_int(0, $total - 1);
        $shapes = ['star', 'triangle', 'square', 'hexagon'];
        $mainShape = $shapes[random_int(0, 3)];
        $baseDots = random_int(3, 5);
        $oddDots = $baseDots + (random_int(0, 1) ? 1 : -1);
        if ($oddDots < 2) $oddDots = 4;

        $W = $cols * $tileW;
        $H = $rows * $tileH;
        $im = imagecreatetruecolor($W, $H);
        imagefilledrectangle($im, 0, 0, $W - 1, $H - 1, imagecolorallocate($im, 235, 238, 244));
        $baseHue = rand_float(0, 360);

        for ($idx = 0; $idx < $total; $idx++) {
            $x0 = ($idx % $cols) * $tileW;
            $y0 = intdiv($idx, $cols) * $tileH;
            [$br, $bgc, $bb] = hsl_to_rgb($baseHue + rand_float(-10, 10), 24, 89);
            imagefilledrectangle($im, $x0 + 3, $y0 + 3, $x0 + $tileW - 4, $y0 + $tileH - 4, imagecolorallocate($im, $br, $bgc, $bb));
            [$sr, $sg, $sb] = hsl_to_rgb($baseHue + 180, 58, 28);
            gd_draw_shape($im, $mainShape, $x0 + $tileW / 2, $y0 + $tileH / 2, 23, rand_float(-18, 18), imagecolorallocate($im, $sr, $sg, $sb), $W, $H, false);
            $dc = $idx === $oddIdx ? $oddDots : $baseDots;
            draw_orbit_dots($im, $x0 + $tileW / 2, $y0 + $tileH / 2, 40, $dc, imagecolorallocate($im, 24, 28, 35), rand_float(0, 360));
        }
        $prompt = 'Find the 1 tile that breaks the dot-count pattern';
    } elseif ($d === 'medium') {
        $cols = 4;
        $rows = 3;
        $tileW = 90;
        $tileH = 90;
        $total = 12;
        $oddIdx = random_int(0, $total - 1);
        $shapes = ['star', 'triangle', 'square', 'hexagon'];
        shuffle($shapes);
        [$s1, $s2] = array_slice($shapes, 0, 2);

        $W = $cols * $tileW;
        $H = $rows * $tileH;
        $im = imagecreatetruecolor($W, $H);
        imagefilledrectangle($im, 0, 0, $W - 1, $H - 1, imagecolorallocate($im, 235, 238, 244));
        $baseHue = rand_float(0, 360);

        for ($idx = 0; $idx < $total; $idx++) {
            $x0 = ($idx % $cols) * $tileW;
            $y0 = intdiv($idx, $cols) * $tileH;
            [$br, $bgc, $bb] = hsl_to_rgb($baseHue + rand_float(-12, 12), 25, 89);
            imagefilledrectangle($im, $x0 + 2, $y0 + 2, $x0 + $tileW - 3, $y0 + $tileH - 3, imagecolorallocate($im, $br, $bgc, $bb));
            [$sr, $sg, $sb] = hsl_to_rgb($baseHue + 180, 58, 28);
            $scol = imagecolorallocate($im, $sr, $sg, $sb);
            $swap = ($idx === $oddIdx);
            gd_draw_shape($im, $s1, $x0 + 27, $y0 + 45, 16, rand_float(-18, 18), $scol, $W, $H, $swap);
            gd_draw_shape($im, $s2, $x0 + 63, $y0 + 45, 16, rand_float(-18, 18), $scol, $W, $H, !$swap);
        }
        $prompt = 'Find the 1 tile where the hollow/filled pair rule flips';
    } else {
        // Hard 4x3 (12 tiles): 11 tiles satisfy dots === sides, 1 breaks it
        $cols = 4;
        $rows = 3;
        $tileW = 90;
        $tileH = 90;
        $total = 12;
        $oddIdx = random_int(0, $total - 1);
        $polySides = ['triangle' => 3, 'square' => 4, 'star' => 5, 'hexagon' => 6];
        $polyKeys = array_keys($polySides);

        $W = $cols * $tileW;
        $H = $rows * $tileH;
        $im = imagecreatetruecolor($W, $H);
        imagefilledrectangle($im, 0, 0, $W - 1, $H - 1, imagecolorallocate($im, 235, 238, 244));
        $baseHue = rand_float(0, 360);

        for ($idx = 0; $idx < $total; $idx++) {
            $x0 = ($idx % $cols) * $tileW;
            $y0 = intdiv($idx, $cols) * $tileH;
            [$br, $bgc, $bb] = hsl_to_rgb($baseHue + rand_float(-10, 10), 24, 89);
            imagefilledrectangle($im, $x0 + 2, $y0 + 2, $x0 + $tileW - 3, $y0 + $tileH - 3, imagecolorallocate($im, $br, $bgc, $bb));
            $sh = $polyKeys[random_int(0, 3)];
            $sides = $polySides[$sh];
            $dots = ($idx === $oddIdx) ? ($sides + (random_int(0, 1) ? 1 : -1)) : $sides;
            if ($dots < 2) $dots = 2;

            [$sr, $sg, $sb] = hsl_to_rgb($baseHue + 175, 58, 28);
            gd_draw_shape($im, $sh, $x0 + 45, $y0 + 45, 19, rand_float(-22, 22), imagecolorallocate($im, $sr, $sg, $sb), $W, $H, false);
            draw_orbit_dots($im, $x0 + 45, $y0 + 45, 33, $dots, imagecolorallocate($im, 22, 25, 32), rand_float(0, 360));
        }
        $prompt = '11 tiles follow a Shape & Dots rule. Click the 1 tile that breaks it';
    }

    $imgData = gd_warp_and_encode($im, $W, $H, [235, 238, 244], max(1.0, $spec['waveAmp'] * 0.30));
    return [
        'type'          => 'odd',
        'text'          => (string) $oddIdx,
        'dup_key'       => 'odd:' . bin2hex(random_bytes(8)),
        'prompt'        => $prompt,
        'image'         => $imgData,
        'meta'          => ['cols' => $cols, 'rows' => $rows, 'count' => $total],
        'caseSensitive' => false,
    ];
}

function gd_draw_pointer($im, float $cx, float $cy, float $r, float $rotDeg, int $color, int $tipColor, int $W, int $H): void {
    gd_draw_shape($im, 'arrow', $cx, $cy, $r, $rotDeg, $color, $W, $H, false);
    $rad = deg2rad($rotDeg - 90);
    $tx = (int) round($cx + cos($rad) * ($r * 0.65));
    $ty = (int) round($cy + sin($rad) * ($r * 0.65));
    imagefilledellipse($im, $tx, $ty, 9, 9, $tipColor);
}

function generate_dial_captcha(array $spec, int $step = 1, int $stage = 1): array {
    $variants = ['dot', 'ref', 'clock'];
    $variant = $variants[($step + $stage) % 3];
    $tol = $spec['dialTol'];

    $W = 220;
    $H = 220;
    $im = imagecreatetruecolor($W, $H);
    $bg0 = [242, 239, 230];
    imagefilledrectangle($im, 0, 0, $W - 1, $H - 1, imagecolorallocate($im, $bg0[0], $bg0[1], $bg0[2]));
    $ringCol = imagecolorallocate($im, 165, 158, 142);
    imagesetthickness($im, 3);
    imageellipse($im, 110, 110, 180, 180, $ringCol);
    imagesetthickness($im, 1);

    for ($i = 0; $i < 50; $i++) {
        $ncol = imagecolorallocate($im, random_int(140, 200), random_int(140, 200), random_int(140, 200));
        imagefilledellipse($im, random_int(10, $W - 10), random_int(10, $H - 10), 3, 3, $ncol);
    }

    [$r, $g, $b] = hsl_to_rgb(rand_float(0, 360), 65, 28);
    $arrowCol = imagecolorallocate($im, $r, $g, $b);
    $tipCol = imagecolorallocate($im, 253, 199, 19);

    $meta = ['tolerance' => $tol, 'variant' => $variant];

    if ($variant === 'dot') {
        $goalAngle = random_int(18, 342);
        do {
            $initialAngle = random_int(15, 345);
            $sep = abs($goalAngle - $initialAngle);
            $sep = min($sep, 360 - $sep);
        } while ($sep < 45);
        $targetUserDeg = (($goalAngle - $initialAngle) % 360 + 360) % 360;

        gd_draw_pointer($im, 110, 110, 56, (float) $initialAngle, $arrowCol, $tipCol, $W, $H);
        $imgData = gd_warp_and_encode($im, $W, $H, $bg0, max(1.0, $spec['waveAmp'] * 0.32));

        // Stationary transparent PNG overlay with target red bullseye dot at $goalAngle
        $ring = imagecreatetruecolor($W, $H);
        imagealphablending($ring, false);
        imagesavealpha($ring, true);
        $trans = imagecolorallocatealpha($ring, 0, 0, 0, 127);
        imagefilledrectangle($ring, 0, 0, $W - 1, $H - 1, $trans);
        imagealphablending($ring, true);

        $rad = deg2rad($goalAngle - 90);
        $dx = (int) round(110 + cos($rad) * 90);
        $dy = (int) round(110 + sin($rad) * 90);
        imagefilledellipse($ring, $dx, $dy, 22, 22, imagecolorallocate($ring, 255, 70, 58));
        imagefilledellipse($ring, $dx, $dy, 10, 10, imagecolorallocate($ring, 255, 240, 220));
        ob_start();
        imagepng($ring, null, 6);
        $ringPng = ob_get_clean();
        unset($ring);

        $meta['ringImage'] = 'data:image/png;base64,' . base64_encode($ringPng);
        $meta['dialLabel'] = 'AIM TIP AT RED DOT';
        $prompt = "Rotate the dial so the arrow points at the RED target dot (±{$tol}°)";
    } elseif ($variant === 'ref') {
        $bands = [[25, 68], [112, 158], [202, 248], [292, 335]];
        $bPick = $bands[random_int(0, 3)];
        $goalAngle = random_int($bPick[0], $bPick[1]);
        do {
            $initialAngle = random_int(15, 345);
            $sep = abs($goalAngle - $initialAngle);
            $sep = min($sep, 360 - $sep);
        } while ($sep < 45);
        $targetUserDeg = (($goalAngle - $initialAngle) % 360 + 360) % 360;

        gd_draw_pointer($im, 110, 110, 56, (float) $initialAngle, $arrowCol, $tipCol, $W, $H);
        $imgData = gd_warp_and_encode($im, $W, $H, $bg0, max(1.0, $spec['waveAmp'] * 0.32));

        // Reference dial (150x150) at $goalAngle with distinct colour
        $RW = 150;
        $ref = imagecreatetruecolor($RW, $RW);
        $rBg = [232, 236, 244];
        imagefilledrectangle($ref, 0, 0, $RW - 1, $RW - 1, imagecolorallocate($ref, $rBg[0], $rBg[1], $rBg[2]));
        imagesetthickness($ref, 2);
        imageellipse($ref, 75, 75, 120, 120, imagecolorallocate($ref, 145, 155, 175));
        imagesetthickness($ref, 1);
        [$rr, $rg, $rb] = hsl_to_rgb(rand_float(0, 360), 65, 30);
        gd_draw_pointer($ref, 75, 75, 40, (float) $goalAngle, imagecolorallocate($ref, $rr, $rg, $rb), imagecolorallocate($ref, 255, 255, 255), $RW, $RW);
        $refData = gd_warp_and_encode($ref, $RW, $RW, $rBg, max(1.0, $spec['waveAmp'] * 0.25));

        $meta['refImage'] = $refData;
        $meta['dialLabel'] = 'MATCH REFERENCE';
        $prompt = "Rotate your dial to match the REFERENCE angle (±{$tol}°)";
    } else {
        // Clock bearing: avoid 12:00
        $hour = random_int(1, 11);
        $half = random_int(0, 1) * 30;
        $goalAngle = ($hour * 30) + ($half === 30 ? 15 : 0);
        do {
            $initialAngle = random_int(15, 345);
            $sep = abs($goalAngle - $initialAngle);
            $sep = min($sep, 360 - $sep);
        } while ($sep < 40);
        $targetUserDeg = (($goalAngle - $initialAngle) % 360 + 360) % 360;

        if ($spec['difficulty'] === 'easy') {
            imagesetthickness($im, 3);
            imageline($im, 110, 20, 110, 32, $ringCol);
            imagesetthickness($im, 1);
        }
        gd_draw_pointer($im, 110, 110, 56, (float) $initialAngle, $arrowCol, $tipCol, $W, $H);
        $imgData = gd_warp_and_encode($im, $W, $H, $bg0, max(1.0, $spec['waveAmp'] * 0.32));

        $timeLabel = sprintf('%d:%02d', $hour, $half);
        $meta['dialLabel'] = '▲ 12:00 ▲';
        $prompt = "Point the arrow to {$timeLabel} on a clock face (±{$tol}°)";
    }

    return [
        'type'          => 'dial',
        'text'          => (string) $targetUserDeg,
        'dup_key'       => 'dial:' . bin2hex(random_bytes(8)),
        'prompt'        => $prompt,
        'image'         => $imgData,
        'meta'          => $meta,
        'caseSensitive' => false,
    ];
}

// ---------- New Type 1: Geetest-style Jigsaw Slider (on real COCO photos or procedural fallback) ----------

function in_jigsaw_mask(int $lx, int $ly): bool {
    $inBase = ($lx >= 5 && $lx <= 40 && $ly >= 11 && $ly <= 46);
    $inTop  = hypot($lx - 22.5, $ly - 11.0) <= 7.5;
    $inRight = hypot($lx - 40.0, $ly - 28.5) <= 7.5;
    $inLeftNotch = hypot($lx - 5.0, $ly - 28.5) <= 6.2;
    return ($inBase || $inTop || $inRight) && !$inLeftNotch;
}

function build_slider_background(int $W, int $H) {
    $pack = photo_pack();
    if ($pack) {
        $pool = $pack['negatives'];
        foreach ($pack['categories'] as $files) {
            $pool = array_merge($pool, $files);
        }
        if ($pool) {
            $pick = $pool[random_int(0, count($pool) - 1)];
            $path = photo_pack_dir() . '/images/' . basename($pick);
            $src = is_file($path) ? @imagecreatefromjpeg($path) : false;
            if ($src) {
                $sw = imagesx($src);
                $sh = imagesy($src);
                $cropW = max(32, (int) round($sw * rand_float(0.78, 1.0)));
                $cropH = max(32, (int) round($cropW * ($H / $W)));
                if ($cropH > $sh) {
                    $cropH = $sh;
                    $cropW = min($sw, (int) round($cropH * ($W / $H)));
                }
                $cx = random_int(0, max(0, $sw - $cropW));
                $cy = random_int(0, max(0, $sh - $cropH));
                $bg = imagecreatetruecolor($W, $H);
                imagecopyresampled($bg, $src, 0, 0, $cx, $cy, $W, $H, $cropW, $cropH);
                unset($src);
                if (random_int(0, 1)) imageflip($bg, IMG_FLIP_HORIZONTAL);
                imagefilter($bg, IMG_FILTER_BRIGHTNESS, random_int(-14, 14));
                imagefilter($bg, IMG_FILTER_CONTRAST, random_int(-10, 10));
                return $bg;
            }
        }
    }

    // Rich procedural fallback (when photo pack is missing in dev/CI)
    $bg = imagecreatetruecolor($W, $H);
    $hue = rand_float(0, 360);
    [$r0, $g0, $b0] = hsl_to_rgb($hue, 45, 72);
    [$r1, $g1, $b1] = hsl_to_rgb($hue + 90, 50, 42);
    for ($y = 0; $y < $H; $y++) {
        $t = $y / ($H - 1);
        imageline($bg, 0, $y, $W - 1, $y, imagecolorallocate(
            $bg,
            (int) round(captcha_lerp($r0, $r1, $t)),
            (int) round(captcha_lerp($g0, $g1, $t)),
            (int) round(captcha_lerp($b0, $b1, $t))
        ));
    }
    for ($i = 0; $i < 18; $i++) {
        [$pr, $pg, $pb] = hsl_to_rgb($hue + rand_float(-150, 150), 60, rand_float(30, 75));
        $col = imagecolorallocatealpha($bg, $pr, $pg, $pb, 45);
        $cx = rand_float(10, $W - 10);
        $cy = rand_float(10, $H - 10);
        if ($i % 2 === 0) {
            imagefilledellipse($bg, (int) $cx, (int) $cy, random_int(28, 80), random_int(28, 80), $col);
        } else {
            $sh = ['star', 'triangle', 'hexagon'][random_int(0, 2)];
            gd_draw_shape($bg, $sh, $cx, $cy, rand_float(18, 42), rand_float(0, 360), $col, $W, $H, false);
        }
    }
    for ($i = 0; $i < 6; $i++) {
        [$lr, $lg, $lb] = hsl_to_rgb(rand_float(0, 360), 65, 30);
        gd_draw_bezier($bg, 0, $W, $H, imagecolorallocate($bg, $lr, $lg, $lb), 2);
    }
    return $bg;
}

function generate_slider_captcha(array $spec): array {
    $W = 360;
    $H = 200;
    $PW = 52;
    $PH = 52;
    $d = $spec['difficulty'];
    $tol = match ($d) {
        'easy'      => 8,
        'medium'    => 6,
        'hard'      => 4,
        'very_hard' => 3,
        default     => 2,
    };
    $decoyCount = match ($d) {
        'easy'      => 0,
        'medium'    => 1,
        'hard'      => 2,
        'very_hard' => 2,
        default     => 3,
    };

    $bg = build_slider_background($W, $H);
    $pieceY = random_int(22, 126);

    // Pick well-spaced X slots inside [78..296]
    $positions = [];
    for ($tries = 0; $tries < 60 && count($positions) < (1 + $decoyCount); $tries++) {
        $cand = random_int(78, 296);
        $ok = true;
        foreach ($positions as $p) {
            if (abs($p - $cand) < 62) {
                $ok = false;
                break;
            }
        }
        if ($ok) $positions[] = $cand;
    }
    $targetX = $positions[0];
    $decoys = array_slice($positions, 1);

    // Extract jigsaw piece with transparent alpha
    $piece = imagecreatetruecolor($PW, $PH);
    imagealphablending($piece, false);
    imagesavealpha($piece, true);
    $trans = imagecolorallocatealpha($piece, 0, 0, 0, 127);
    imagefilledrectangle($piece, 0, 0, $PW - 1, $PH - 1, $trans);

    $borderCol = imagecolorallocatealpha($piece, 253, 224, 95, 10);
    for ($ly = 0; $ly < $PH; $ly++) {
        for ($lx = 0; $lx < $PW; $lx++) {
            if (!in_jigsaw_mask($lx, $ly)) continue;
            $isEdge = !in_jigsaw_mask($lx - 1, $ly) || !in_jigsaw_mask($lx + 1, $ly)
                || !in_jigsaw_mask($lx, $ly - 1) || !in_jigsaw_mask($lx, $ly + 1);
            if ($isEdge) {
                imagesetpixel($piece, $lx, $ly, $borderCol);
            } else {
                $rgb = imagecolorat($bg, $targetX + $lx, $pieceY + $ly);
                imagesetpixel($piece, $lx, $ly, $rgb & 0x00FFFFFF);
            }
        }
    }

    // Carve target cutout + fake ghost cutouts into $bg
    $darkenHole = function ($hx, $hy, bool $isFake) use ($bg, $PW, $PH, $H) {
        $bgBorder = imagecolorallocate($bg, 255, 255, 255);
        for ($ly = 0; $ly < $PH; $ly++) {
            for ($lx = 0; $lx < $PW; $lx++) {
                if (!in_jigsaw_mask($lx, $ly)) continue;
                $bx = $hx + $lx;
                $by = $hy + $ly;
                $isEdge = !in_jigsaw_mask($lx - 1, $ly) || !in_jigsaw_mask($lx + 1, $ly)
                    || !in_jigsaw_mask($lx, $ly - 1) || !in_jigsaw_mask($lx, $ly + 1);
                if ($isEdge) {
                    imagesetpixel($bg, $bx, $by, $bgBorder);
                } else {
                    $sy = $isFake ? (($by + 28) % $H) : $by;
                    $rgb = imagecolorat($bg, $bx, $sy);
                    $r = (int) ((($rgb >> 16) & 0xFF) * 0.42);
                    $g = (int) ((($rgb >> 8) & 0xFF) * 0.42);
                    $b = (int) (($rgb & 0xFF) * 0.42);
                    imagesetpixel($bg, $bx, $by, imagecolorallocate($bg, $r, $g, $b));
                }
            }
        }
    };

    $darkenHole($targetX, $pieceY, false);
    foreach ($decoys as $dx) {
        $darkenHole($dx, max(12, min($H - $PH - 12, $pieceY + random_int(-5, 5))), true);
    }

    ob_start();
    imagejpeg($bg, null, 78);
    $bgJpg = ob_get_clean();
    ob_start();
    imagepng($piece, null, 6);
    $piecePng = ob_get_clean();
    unset($bg, $piece);

    return [
        'type'          => 'slider',
        'text'          => (string) $targetX,
        'dup_key'       => 'slider:' . bin2hex(random_bytes(8)),
        'prompt'        => 'Slide the puzzle piece into its matching cutout',
        'image'         => 'data:image/jpeg;base64,' . base64_encode($bgJpg),
        'meta'          => [
            'w'         => $W,
            'h'         => $H,
            'pieceW'    => $PW,
            'pieceH'    => $PH,
            'pieceY'    => $pieceY,
            'maxX'      => $W - $PW,
            'tolerance' => $tol,
            'piece'     => 'data:image/png;base64,' . base64_encode($piecePng),
        ],
        'caseSensitive' => false,
    ];
}

// ---------- New Type 2: Click-in-Order (GeeTest Coordinate Sequence) ----------

function generate_sequence_captcha(array $spec): array {
    $W = 360;
    $H = 240;
    $d = $spec['difficulty'];
    $hitRadius = match ($d) {
        'easy'      => 26,
        'medium'    => 24,
        'hard'      => 24,
        'very_hard' => 22,
        default     => 20,
    };

    $im = imagecreatetruecolor($W, $H);
    $hue = rand_float(0, 360);
    $bg0 = hsl_to_rgb($hue, 28, 90);
    $bg1 = hsl_to_rgb($hue + 45, 34, 82);
    for ($y = 0; $y < $H; $y++) {
        $t = $y / ($H - 1);
        imageline($im, 0, $y, $W - 1, $y, imagecolorallocate(
            $im,
            (int) round(captcha_lerp($bg0[0], $bg1[0], $t)),
            (int) round(captcha_lerp($bg0[1], $bg1[1], $t)),
            (int) round(captcha_lerp($bg0[2], $bg1[2], $t))
        ));
    }

    for ($i = 0; $i < 90; $i++) {
        [$nr, $ng, $nb] = hsl_to_rgb($hue + rand_float(-40, 40), 45, rand_float(38, 65));
        imagefilledellipse($im, random_int(0, $W - 1), random_int(0, $H - 1), 3, 3, imagecolorallocatealpha($im, $nr, $ng, $nb, 55));
    }
    for ($i = 0; $i < 4; $i++) {
        [$nr, $ng, $nb] = hsl_to_rgb($hue + rand_float(-35, 35), 50, 45);
        gd_draw_bezier($im, 0, $W, $H, imagecolorallocate($im, $nr, $ng, $nb), 1);
    }

    $totalItems = match ($d) {
        'easy'      => 6,
        'medium'    => 8,
        'hard'      => 8,
        'very_hard' => 9,
        default     => 10,
    };
    $points = [];
    for ($tries = 0; $tries < 300 && count($points) < $totalItems; $tries++) {
        $cx = random_int(36, $W - 36);
        $cy = random_int(36, $H - 36);
        $ok = true;
        foreach ($points as $p) {
            if (hypot($p[0] - $cx, $p[1] - $cy) < 54) {
                $ok = false;
                break;
            }
        }
        if ($ok) $points[] = [$cx, $cy];
    }

    $targetCoords = [];
    if (in_array($d, ['hard', 'very_hard', 'extreme'], true)) {
        // Hard+: 8-10 distinct 2-digit numbers in tilted circles; tap 5 or 6 smallest ascending
        $reqNums = $d === 'extreme' ? 6 : 5;
        $nums = [];
        while (count($nums) < count($points)) {
            $cand = random_int(11, 98);
            if (!in_array($cand, $nums, true)) $nums[] = $cand;
        }
        $pairs = [];
        foreach ($points as $idx => $pt) {
            $pairs[] = ['num' => $nums[$idx], 'pt' => $pt];
            [$cr, $cg, $cb] = hsl_to_rgb($hue + rand_float(120, 240), 55, 32);
            $badgeCol = imagecolorallocatealpha($im, $cr, $cg, $cb, 95);
            imagefilledellipse($im, $pt[0], $pt[1], 44, 44, $badgeCol);
            imageellipse($im, $pt[0], $pt[1], 44, 44, imagecolorallocate($im, $cr, $cg, $cb));
            gd_draw_glyph_str($im, (string) $nums[$idx], $pt[0], $pt[1], 28, imagecolorallocate($im, 20, 22, 28), $W, $H, 24);
        }
        usort($pairs, fn($a, $b) => $a['num'] <=> $b['num']);
        foreach (array_slice($pairs, 0, $reqNums) as $p) {
            $targetCoords[] = $p['pt'];
        }
        $prompt = "Tap the {$reqNums} SMALLEST numbers in ascending order (smallest → largest)";
    } else {
        $reqCount = $d === 'easy' ? 4 : 5;
        $pool = str_split('ABCDEFGHJKLMNPQRSTUVWXYZ23456789');
        shuffle($pool);
        $chosenChars = array_slice($pool, 0, count($points));
        $targetChars = array_slice($chosenChars, 0, $reqCount);
        foreach ($points as $idx => $pt) {
            [$cr, $cg, $cb] = hsl_to_rgb($hue + rand_float(120, 240), 62, 28);
            $badgeCol = imagecolorallocatealpha($im, $cr, $cg, $cb, 98);
            imagefilledellipse($im, $pt[0], $pt[1], 42, 42, $badgeCol);
            gd_draw_glyph_str($im, $chosenChars[$idx], $pt[0], $pt[1], 38, imagecolorallocate($im, $cr, $cg, $cb), $W, $H, $d === 'easy' ? 25 : 42);
            if ($idx < $reqCount) {
                $targetCoords[] = $pt;
            }
        }
        $prompt = 'Tap in exact order: ' . implode(' → ', $targetChars);
    }

    $imgData = gd_warp_and_encode($im, $W, $H, $bg0, 2.0);
    return [
        'type'          => 'sequence',
        'text'          => implode(';', array_map(fn($pt) => "{$pt[0]},{$pt[1]}", $targetCoords)),
        'dup_key'       => 'sequence:' . bin2hex(random_bytes(8)),
        'prompt'        => $prompt,
        'image'         => $imgData,
        'meta'          => [
            'w'              => $W,
            'h'              => $H,
            'requiredClicks' => count($targetCoords),
            'hitRadius'      => $hitRadius,
        ],
        'caseSensitive' => false,
    ];
}

// ---------- New Type 3: Dice / Tile Subset Sum (Arkose MatchKey style) ----------

function draw_die_face($im, int $cx, int $cy, int $size, int $val, int $bgCol, int $borderCol, int $pipCol): void {
    $half = intdiv($size, 2);
    imagefilledrectangle($im, $cx - $half, $cy - $half, $cx + $half, $cy + $half, $bgCol);
    imagerectangle($im, $cx - $half, $cy - $half, $cx + $half, $cy + $half, $borderCol);
    $off = max(4, (int) round($size * 0.27));
    $r = max(4, (int) round($size * 0.16));
    $pips = [
        1 => [[0, 0]],
        2 => [[-$off, -$off], [$off, $off]],
        3 => [[-$off, -$off], [0, 0], [$off, $off]],
        4 => [[-$off, -$off], [$off, -$off], [-$off, $off], [$off, $off]],
        5 => [[-$off, -$off], [$off, -$off], [0, 0], [-$off, $off], [$off, $off]],
        6 => [[-$off, -$off], [$off, -$off], [-$off, 0], [$off, 0], [-$off, $off], [$off, $off]],
    ][$val] ?? [[0, 0]];
    foreach ($pips as [$px, $py]) {
        imagefilledellipse($im, $cx + $px, $cy + $py, $r, $r, $pipCol);
    }
}

function generate_sum_captcha(array $spec): array {
    $d = $spec['difficulty'];
    $tileSize = 116;
    $W = $tileSize * 3;
    $im = imagecreatetruecolor($W, $W);
    imagefilledrectangle($im, 0, 0, $W - 1, $W - 1, imagecolorallocate($im, 236, 234, 226));
    $dieBg = imagecolorallocate($im, 252, 250, 245);
    $dieBorder = imagecolorallocate($im, 80, 86, 98);
    $pipCol = imagecolorallocate($im, 26, 30, 38);

    if (in_array($d, ['hard', 'very_hard', 'extreme'], true)) {
        // Unique 3-tile subset sum out of 9 distinct integers
        $goalSum = 0;
        $correctIdx = [];
        $vals = [];
        $minVal = $d === 'hard' ? 7 : 12;
        $maxVal = $d === 'hard' ? 34 : ($d === 'very_hard' ? 45 : 58);
        for ($attempt = 0; $attempt < 60; $attempt++) {
            $pool = range($minVal, $maxVal);
            shuffle($pool);
            $cand = array_slice($pool, 0, 9);
            $sumMap = [];
            for ($i = 0; $i < 9; $i++) {
                for ($j = $i + 1; $j < 9; $j++) {
                    for ($k = $j + 1; $k < 9; $k++) {
                        $s = $cand[$i] + $cand[$j] + $cand[$k];
                        $sumMap[$s][] = [$i, $j, $k];
                    }
                }
            }
            $uniques = array_keys(array_filter($sumMap, fn($combos) => count($combos) === 1));
            if ($uniques) {
                $goalSum = $uniques[random_int(0, count($uniques) - 1)];
                $correctIdx = $sumMap[$goalSum][0];
                $vals = $cand;
                break;
            }
        }
        if (!$correctIdx) {
            $vals = [9, 12, 15, 18, 22, 26, 31, 35, 40];
            $correctIdx = [0, 1, 2];
            $goalSum = 36;
        }
        sort($correctIdx);
        for ($idx = 0; $idx < 9; $idx++) {
            $x0 = ($idx % 3) * $tileSize;
            $y0 = intdiv($idx, 3) * $tileSize;
            $hue = rand_float(0, 360);
            [$br, $bgc, $bb] = hsl_to_rgb($hue, 24, 88);
            imagefilledrectangle($im, $x0 + 3, $y0 + 3, $x0 + $tileSize - 4, $y0 + $tileSize - 4, imagecolorallocate($im, $br, $bgc, $bb));
            [$sr, $sg, $sb] = hsl_to_rgb($hue + 180, 58, 24);
            gd_draw_glyph_str($im, (string) $vals[$idx], $x0 + $tileSize / 2, $y0 + $tileSize / 2, 48, imagecolorallocate($im, $sr, $sg, $sb), $W, $W, 18);
        }
        $prompt = "Select the 3 tiles whose numbers add up to {$goalSum}";
    } else {
        $dicePerTile = $d === 'easy' ? 2 : 3;
        $goalSum = $d === 'easy' ? random_int(6, 10) : random_int(9, 14);
        $targetCount = random_int(3, 4);
        $indices = range(0, 8);
        shuffle($indices);
        $correctIdx = array_slice($indices, 0, $targetCount);
        sort($correctIdx);
        $correctSet = array_flip($correctIdx);

        for ($idx = 0; $idx < 9; $idx++) {
            $x0 = ($idx % 3) * $tileSize;
            $y0 = intdiv($idx, 3) * $tileSize;
            $hue = rand_float(0, 360);
            [$br, $bgc, $bb] = hsl_to_rgb($hue, 22, 87);
            imagefilledrectangle($im, $x0 + 3, $y0 + 3, $x0 + $tileSize - 4, $y0 + $tileSize - 4, imagecolorallocate($im, $br, $bgc, $bb));

            $wantMatch = isset($correctSet[$idx]);
            $dice = [];
            for ($t = 0; $t < 80; $t++) {
                $cand = [];
                for ($k = 0; $k < $dicePerTile; $k++) $cand[] = random_int(1, 6);
                $sum = array_sum($cand);
                if (($wantMatch && $sum === $goalSum) || (!$wantMatch && $sum !== $goalSum)) {
                    $dice = $cand;
                    break;
                }
            }
            if (!$dice) {
                $dice = $wantMatch ? ($dicePerTile === 2 ? [3, $goalSum - 3] : [3, 3, $goalSum - 6]) : array_fill(0, $dicePerTile, 1);
            }

            if ($dicePerTile === 2) {
                draw_die_face($im, $x0 + 36, $y0 + 58, 36, $dice[0], $dieBg, $dieBorder, $pipCol);
                draw_die_face($im, $x0 + 80, $y0 + 58, 36, $dice[1], $dieBg, $dieBorder, $pipCol);
            } else {
                draw_die_face($im, $x0 + 36, $y0 + 38, 32, $dice[0], $dieBg, $dieBorder, $pipCol);
                draw_die_face($im, $x0 + 80, $y0 + 38, 32, $dice[1], $dieBg, $dieBorder, $pipCol);
                draw_die_face($im, $x0 + 58, $y0 + 80, 32, $dice[2], $dieBg, $dieBorder, $pipCol);
            }
        }
        $prompt = $d === 'easy'
            ? "Select all tiles whose dice pips add up to {$goalSum}"
            : "Select all tiles where the 3 dice add up to {$goalSum}";
    }

    $imgData = gd_warp_and_encode($im, $W, $W, [236, 234, 226], max(1.0, $spec['waveAmp'] * 0.25));
    return [
        'type'          => 'sum',
        'text'          => implode(',', $correctIdx),
        'dup_key'       => 'sum:' . bin2hex(random_bytes(8)),
        'prompt'        => $prompt,
        'image'         => $imgData,
        'meta'          => ['cols' => 3, 'rows' => 3, 'count' => 9],
        'caseSensitive' => false,
    ];
}

function generate_captcha(
    string $difficulty,
    int $step = 1,
    int $target = 15,
    bool $progressive = true,
    string $mode = 'mixed',
    int $stage = 1,
    int $totalStages = 1
): array {
    $spec = captcha_spec($difficulty, $step, $target, $progressive);
    $type = captcha_type_for_step($mode, $step, $stage, $totalStages);

    switch ($type) {
        case 'math':
            $out = generate_math_captcha($spec);
            break;
        case 'grid':
            $out = generate_grid_captcha($spec);
            break;
        case 'photo':
            $out = generate_photo_captcha($spec);
            break;
        case 'slider':
            $out = generate_slider_captcha($spec);
            break;
        case 'sequence':
            $out = generate_sequence_captcha($spec);
            break;
        case 'sum':
            $out = generate_sum_captcha($spec);
            break;
        case 'odd':
            $out = generate_odd_captcha($spec);
            break;
        case 'dial':
            $out = generate_dial_captcha($spec, $step, $stage);
            break;
        case 'text':
        default:
            $text = random_captcha_text($spec);
            $out = [
                'type'          => 'text',
                'text'          => $text,
                'dup_key'       => normalize_captcha_answer($spec['difficulty'], $text),
                'prompt'        => $spec['caseSensitive']
                    ? 'Type the characters (case-sensitive)'
                    : 'Type the characters',
                'image'         => render_text_or_math_png($text, $spec, false),
                'meta'          => null,
                'caseSensitive' => $spec['caseSensitive'],
            ];
            break;
    }

    $out['step'] = $step;
    $out['stage'] = $stage;
    $out['total_stages'] = $totalStages;
    $out['target'] = $target;
    $out['difficulty'] = $spec['difficulty'];
    $out['progress_pct'] = (int) round($spec['progress'] * 100);
    return $out;
}

function verify_captcha_submission(array $captchaRow, string $difficulty, string $submitted): bool {
    $type = $captchaRow['type'] ?? 'text';
    $expected = (string) ($captchaRow['answer'] ?? '');

    if ($type === 'grid' || $type === 'photo' || $type === 'sum') {
        $expArr = array_values(array_filter(array_map('trim', explode(',', $expected)), fn($x) => $x !== ''));
        $subArr = array_values(array_unique(array_filter(array_map('trim', explode(',', $submitted)), fn($x) => $x !== '')));
        sort($expArr);
        sort($subArr);
        return count($expArr) > 0 && $expArr === $subArr;
    }

    if ($type === 'math') {
        $sub = ltrim(trim($submitted), '+');
        return preg_match('/^-?\d+(\.0+)?$/', $sub) === 1 && (int) $sub === (int) trim($expected);
    }

    if ($type === 'odd') {
        return trim($submitted) !== '' && hash_equals(trim($expected), trim($submitted));
    }

    if ($type === 'slider') {
        if (!is_numeric(trim($submitted))) return false;
        $meta = !empty($captchaRow['meta_json']) ? json_decode($captchaRow['meta_json'], true) : [];
        $tol = (int) ($meta['tolerance'] ?? 6);
        return abs((float) trim($submitted) - (float) $expected) <= $tol;
    }

    if ($type === 'sequence') {
        $meta = !empty($captchaRow['meta_json']) ? json_decode($captchaRow['meta_json'], true) : [];
        $rad = (float) ($meta['hitRadius'] ?? 24);
        $expPts = array_values(array_filter(explode(';', $expected), fn($s) => trim($s) !== ''));
        $subPts = array_values(array_filter(explode(';', $submitted), fn($s) => trim($s) !== ''));
        if (count($expPts) === 0 || count($expPts) !== count($subPts)) return false;
        foreach ($expPts as $i => $ep) {
            $ePair = explode(',', $ep);
            $sPair = explode(',', $subPts[$i]);
            if (count($ePair) !== 2 || count($sPair) !== 2) return false;
            if (!is_numeric($sPair[0]) || !is_numeric($sPair[1])) return false;
            if (hypot((float) $sPair[0] - (float) $ePair[0], (float) $sPair[1] - (float) $ePair[1]) > $rad) {
                return false;
            }
        }
        return true;
    }

    if ($type === 'dial') {
        if (!is_numeric(trim($submitted))) return false;
        $meta = !empty($captchaRow['meta_json']) ? json_decode($captchaRow['meta_json'], true) : [];
        $tol = (int) ($meta['tolerance'] ?? 8);
        $subDeg = (((int) round((float) $submitted)) % 360 + 360) % 360;
        $expDeg = (((int) $expected) % 360 + 360) % 360;
        $diff = abs($subDeg - $expDeg);
        $diff = min($diff, 360 - $diff);
        return $diff <= $tol;
    }

    // Default: text
    $normSub = normalize_captcha_answer($difficulty, $submitted);
    $normExp = normalize_captcha_answer($difficulty, $expected);
    return $normSub !== '' && hash_equals($normExp, $normSub);
}
