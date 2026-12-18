# 3D capture photo set format (v1)

Owner: capture app thread (index.html). The point cloud module reads this; it never writes to the capture app's storage.

## Rig assumptions
- Camera is fixed. The subject (a person) turns in place between shots.
- Treat each photo as the camera orbiting the subject by **-angleDeg** around the vertical axis through the subject.
- `dir: "left"` = subject turns to their left = counterclockwise seen from above. `"right"` = clockwise.
- Background is static, so it must be masked or ignored (it does not rotate with the subject).
- Default 24 shots per circle (15° per turn). Choices 8, 12, 24, 36. Imported sets can be any count, angles spread evenly.
- Optional circle 2: phone raised about a foot and tilted down; same shot count; the subject starts facing the camera again.

## In memory: the PhotoSet object handed to the point cloud module

```js
{
  version: 1,
  meta: {
    id: "set-20261218110000-ab12",
    created: "2026-12-18T11:00:00.000Z",   // ISO
    source: "camera" | "import",
    subject: "person",
    shotsPerRing: 24,
    rings: 1 | 2,
    dir: "left" | "right",
    camera: { facing: "environment"|"user"|"unknown", label, width, height, frameRate,
              mirroredPreview, note }        // may be null on an empty set
  },
  manifest: { ...capture.json contents, see below },
  images: [                                 // sorted by ring, then index
    { file: "images/r1_01_000deg.jpg",      // same name used in the zip
      ring: 1, index: 1,                    // 1-based
      angleDeg: 0,                          // subject rotation for this shot
      width: 3024, height: 4032,
      takenAt: "ISO", sharpness: 1234,      // Laplacian variance on a 200px-wide grey copy; null if unknown
      maybeBlurry: false,
      blob: Blob /* image/jpeg */ }
  ]
}
```
Photos are JPEG, unmirrored (as the sensor sees them), usually portrait. Missing shots are simply absent from `images`.

## Plug-in contract for the point cloud module

The shell loads `./pointcloud/pointcloud.js` with a dynamic `import()` when the user taps **Make point cloud** on the review screen, and calls:

```js
const mod = await import('./pointcloud/pointcloud.js');
await mod.mount(containerElement, photoSet, {
  onClose: () => {},                     // call when the user leaves the point cloud screen
  toast: (text) => {},                   // small status message helper
  save: async (filename, blob) => {},    // saves a file in the Claude viewer or a normal browser; see the extension note below
});
```
- `containerElement` is an empty full-screen `<section>` the module owns until `onClose()`. Style inside it; the shell's CSS variables (`--bg --deep --ink --soft --lime --coral --go --line --card`) are available.
- Optional `export function unmount()` is called if present when the screen closes.
- Plain ES module, no build step. Libraries only from cdnjs.cloudflare.com / cdn.jsdelivr.net/npm / unpkg.com (the claude.ai page blocks other hosts and all fetch() to other hosts).
- If the module file is missing, the shell shows "Point cloud step not added yet".
- `save` in the Claude viewer goes through the downloads capability, whose allowed extensions are: gif png jpg jpeg webp mp4 webm mov txt json md docx pptx epub csv ttf html svg pdf xlsx zip fig ics mp3 m4a tif tiff otf woff2 psd ai sketch step stp stl 3mf. **.ply and .obj are not on that list**: wrap them in a .zip (or use .stl / .json) for the viewer.

Debug hook: `window.__cap3d.photoSet()` returns the PhotoSet for the open set.

## Zip layout (Save as zip)
```
images/r<ring>_<NN>_<AAA>deg.jpg   e.g. images/r1_07_090deg.jpg (ring 1-based, NN 2-digit 1-based, angle rounded)
capture.json                       the manifest
README.txt
```
capture.json:
```json
{
  "format": "3d-capture/1",
  "created": "ISO", "subject": "person", "source": "camera",
  "shotsPerRing": 24, "degreesPerTurn": 15,
  "rings": [{"ring": 1, "height": "level"}, {"ring": 2, "height": "raised about a foot, tilted down"}],
  "turnDirection": "subject turns to their left (counterclockwise seen from above)",
  "rig": "Camera is fixed; the subject turns in place. ...",
  "camera": { "facing": "environment", "label": "...", "width": 3024, "height": 4032, "frameRate": 30, "mirroredPreview": false, "note": "..." },
  "images": [ { "file": "images/r1_01_000deg.jpg", "ring": 1, "index": 1, "angleDeg": 0,
                "width": 3024, "height": 4032, "takenAt": "ISO", "sharpness": 1234, "maybeBlurry": false } ]
}
```
A point cloud module that also accepts a dropped zip should read capture.json and the files it names.

## Where the app lives
Private claude.ai page "3D capture", slug d499101d-b14e-4788-81d1-4c7f6d837fa6. It is published from files, so adding `pointcloud/pointcloud.js` (and any other files under pointcloud/) means republishing that slug with publish_files, keeping index.html. Coordinate through the capture thread before republishing.
