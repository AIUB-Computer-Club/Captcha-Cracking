<?php
// Generates a tiny placeholder photo pack for CI / local tests (NOT real photos).
//   php tests/fixtures/make-photo-pack.php <output-dir>
// Layout matches scripts/build-photo-pack.mjs: manifest.json + images/*.jpg
if (PHP_SAPI !== 'cli') exit('CLI only');

$out = rtrim($argv[1] ?? '', '/\\');
if ($out === '') {
    fwrite(STDERR, "Usage: php make-photo-pack.php <output-dir>\n");
    exit(1);
}
@mkdir($out . '/images', 0777, true);

$n = 0;
$make = function (int $hue) use ($out, &$n): string {
    $im = imagecreatetruecolor(320, 320);
    imagefilledrectangle($im, 0, 0, 319, 319, imagecolorallocate($im, ($hue * 7) % 200 + 30, ($hue * 13) % 200 + 30, ($hue * 29) % 200 + 30));
    imagefilledellipse($im, 160, 160, 120 + ($hue % 5) * 20, 120, imagecolorallocate($im, 240, 240, 240));
    $name = sprintf('p%04d.jpg', ++$n);
    imagejpeg($im, $out . '/images/' . $name, 80);
    return $name;
};

$cats = [];
foreach (['bus', 'bicycle', 'car', 'boat'] as $ci => $cat) {
    $cats[$cat] = [];
    for ($i = 0; $i < 10; $i++) $cats[$cat][] = $make($ci * 40 + $i);
}
$hard = [];
foreach (['bus', 'car'] as $ci => $cat) {
    $hard[$cat] = [];
    for ($i = 0; $i < 6; $i++) $hard[$cat][] = $make(200 + $ci * 20 + $i);
}
$neg = [];
for ($i = 0; $i < 24; $i++) $neg[] = $make(300 + $i);

file_put_contents($out . '/manifest.json', json_encode([
    'version' => 1,
    'size' => 320,
    'categories' => $cats,
    'hard_negatives' => $hard,
    'negatives' => $neg,
]));
echo "Fixture photo pack written to {$out} ({$n} images)\n";
