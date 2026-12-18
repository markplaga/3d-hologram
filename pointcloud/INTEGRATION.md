# Point cloud maker: how it plugs into the capture app

The capture app imports pointcloud/pointcloud.js and calls mount(el, photoSet, {onClose, toast, save}),
exactly as FORMAT.md describes. pointcloud.js loads the files below and hands the photo set to the maker.
Inside the Claude viewer, Save PLY saves a zip holding the .ply, because the viewer's downloads don't take .ply.

Using the maker directly:

Files: carve.js (core, window.PCCore), viewer.js (window.PCViewer), maker.js (window.PointCloudMaker), vendor/*.js.
Load carve.js, viewer.js, maker.js with plain script tags. tf.min.js, body-pix and the weights (~10 MB) load lazily
the first time someone picks "Find the person (AI)". fflate loads lazily when a zip is opened.

    const pcm = PointCloudMaker.mount(document.getElementById('somediv'), {
      base: 'pointcloud/',          // path prefix for the vendor/ folder
      onCloud: pc => {},            // optional: called with {positions, colors, normals, count, info}
    });
    pcm.loadZip(file);              // a zip saved by the capture app (reads capture.json)
    pcm.loadFiles(fileList);        // loose photos, taken in order, even angles assumed
    pcm.loadShots(shots, manifest); // straight from the capture app, no zip:
                                    //   shots = [{blob, angleDeg, name, ring}], manifest = capture.json object (optional)
    pcm.run();                      // same as pressing "Make point cloud"

Notes
- Only the level ring (ring 1 in capture.json) is used. Raised-ring photos are left out and the page says so.
- turnDirection text containing "left" or "right" sets the "They turned" option.
- Save PLY uses the claude.ai downloads capability when present, else an <a download> link.
  The capture app's page needs `downloads` declared for that to work inside claude.ai.
