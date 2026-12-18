Real phone photos for the cutout evaluation (src/capture/dev/eval.mjs).

Drop files here as  <name>.jpg|jpeg|png|webp  and optionally a ground-truth mask
<name>.mask.png  (white = subject, black = background, same size as the photo after
EXIF rotation). Photos without a mask are still run and screenshotted to
tests/out/2d-real-<name>.png; only masked ones count towards the IoU table.

Run:  npx vite --port 5181 --strictPort   then   node src/capture/dev/eval.mjs
