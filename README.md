# 3D Hologram

A phone web app for capturing a person in 3D.

1. **Capture:** guides the setup, then takes 24 photos (8, 12, 24 or 36) while the person turns in place, with a chime and a spoken "turn" between shots. Optional second, higher circle.
2. **Point cloud:** "Make point cloud" turns the set into 3D points you can spin, with a hologram view, and saves a PLY.

Open `index.html` on a phone in Safari over HTTPS (for example GitHub Pages). The camera needs HTTPS and won't run inside an embedded viewer.

- `index.html`: capture app shell
- `pointcloud/`: point cloud module (plain scripts, vendored TensorFlow.js + BodyPix for finding the person)
- `FORMAT.md`: photo-set format and the plug-in contract between the two
