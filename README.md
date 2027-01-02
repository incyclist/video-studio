# Incyclist Video Studio

Creates video routes for [Incyclist](https://incyclist.com) from GoPro footage and the GPX or TCX recording of a bike computer.
For every video you get **XML (`<gpx-import>`) + MP4 + GPX + preview image**. The user interface is available in German and English.

## ffmpeg

Video Studio needs [ffmpeg](https://ffmpeg.org), a free program that reads and writes videos. The installers do not contain it.
An installed ffmpeg (5 or newer, with H.264 encoder) is found automatically. Otherwise the app asks for it when you add the first recording:
open the download page, load the file that is named there, and choose it or drop it on the dialog. This is needed only once.
The dialog can also search again or use an installed program that you choose, and *Help → ffmpeg …* changes the choice later.

## Using it

1. **Load** – choose the folder of the camera (`*.MP4`, `*.LRV`, `*.THM`; subfolders are searched as well) and the GPX or TCX file (activity exported
   from Garmin Connect). Split GoPro recordings (`GH010042`, `GH020042`, …) are joined. LRV files are used as fast preview, THM files are ignored.
2. **Reference point** – which picture belongs to which place? This is matched automatically by the best information there is:
   the GPS of the camera → its motion sensor → the motion in the picture (stops are matched with the speed) → its clock.
   The buttons *Stop 1, 2, …* show whether it is right: the bike must be standing there. If not, go to a place in the recording that you
   recognise, press *Match this picture* and click the same place on the map or in the speed curve. One point is enough for all recordings.
   If the GPS of the camera fits to the ride, this step is optional and *Next* goes directly to the videos.
3. **Choose videos** – only start and end of the videos. One video per recording is suggested, or on request (*Split again*) videos of about 30 minutes,
   split at a stop if possible. To make your own, go to a place in the recording and press *Start video here*, then *End video here*, as often as you like.
   A right-click in the picture, on the map or in the timeline does the same, on a stop it starts the video behind it. You can also drag a range in the
   timeline and press *As new video*. A suggestion that you have not touched is replaced by your own video of the same part.
4. **Edit** – everything else is done in one video. Map, timeline and clock then show only this video:
   - **Start/end** – type, use the current picture, or drag the edges in the timeline.
   - **Cuts** – stops are removed already. One click keeps or removes a stop: in the list, in the timeline, on the map or in the picture. To cut out something
     else, right-click the first place (*Start cut here*) and then the second one (*End cut here*), or drag a range in the timeline. Right-click on a cut or
     next to it to move its start or end. If the position changes by more than 10 m (at a stop: 25 m), a *cut marker* is written to the XML, unless you choose otherwise.
   - **Tasks** – checklist of the problems that were found automatically (gradient spikes, jumps in speed, also at a cut, too slow, GPS gaps, missing cut markers).
     Accept the recommended solution, choose another one, or dismiss it. The same with a right-click on the mark in the timeline. If a solution was not
     enough, the task stays open and says so.
   - **Track** – *Match whole video to road* moves the GPS points onto the road of OpenStreetMap that was ridden, without changing the playback speed. The ride stays in sync with the video: where the road on the map is clearly longer or shorter than the ride, the GPS is kept. Places where another road is
     almost as likely become tasks. Wrong road: right-click the right one on the map (*Route along this road*). To use the GPS again, select a range in the timeline and press *Keep GPS*.
     Mark the start and end of a climb where you see it in the video, and the profile is moved to fit. Select a range in the timeline to smooth it,
     limit the gradient or even out the speed.
   - **Texts** – what riders read at a place for 5 seconds, for example which castle is on the left: press `T` or right-click the place. In any language, as many as you like;
     riders with another language see the English text. Drag the mark in the timeline to move it.
     *Show copyright and licence at the beginning* adds a text with what you entered in *Details*. It follows these fields until you change its wording.
   - **Details** – title, country (detected), description, segments, preview image (384×216, from the film or an imported JPG, PNG or WebP) and *Next-Video*.
     Optional: *copyright holder* (kept for the next ride, the year is added) and *licence*, for example a Creative Commons licence, private use only or your own.
     They are written to the XML and to the metadata of every video that the app writes. A video that stays as it is, for example that of an opened route, is never changed.
     Below the list you see what the licence means. *Compare licences* shows what each one allows.
   - **Privacy** – only if you have turned it on, see [Blurring faces](#blurring-faces).
   - **Export** – plays the result without the cuts, with elevation profile, gradient and speed, and exports it, or all videos together. There are presets for the video format
     (H.264, H.265 or AV1, resolution, frame rate, quality or bitrate, software or graphics card). Your own can be saved and used for new projects.
     Before it starts you see the estimated size and the free space. *Only XML and GPX* leaves out the video: create it later with another export into the same folder.
     If there is already a video with this name, you can keep it. It is not changed, only the files next to it are written. The app compares its length with the route.
     Later you can change title, texts, cut markers, preview image or profile and press *Update in Incyclist* or *Update the exported route*: the exported video stays as it is.
     It is encoded again only if start, end, cuts, reference point or video format have changed.
   - **Quick preview** (button in *Export*) – a small 480p version of the video, created as fast as possible, to ride it in Incyclist before the long export. If the camera has written LRV files,
     they are used and it is much faster. Nothing is asked: it is kept in the folder of the app, *Try it in Incyclist* gives it to Incyclist, and the next one replaces it.
     The route has *(Preview)* in its title and the same id as the exported route, so the final version takes its place in Incyclist. The preview is deleted then.

### Blurring faces

For videos that you share with others. *Edit → Blur faces …* in the menu downloads an add-on from GitHub once (20 MB, no account needed) and adds the tab *Privacy* to step 4.
There you see how long a search takes on your computer, about as long as the video, longer where many people are, and start it. You can go on working, stop it and continue later.
Only what ends up in the video is searched. Heads with a clearly visible face are followed and blurred in the preview, in the export and in the preview image from the film.
The results are saved in the project. If you change start, end or cuts, only the rest has to be searched. One switch turns the blur on or off for the whole project.

Everything found is blurred, and you can look through it: small pictures of all places are listed, `N` and `Shift+N` jump from one to the next. `×` deletes a place that is not a face, and a new search does not bring it back.
If a face was missed, right-click it in the picture and choose *Blur here* (or press `B`), drag the box over the head and press *Done*. The app follows it up to 10 seconds in both directions.
Check start and end then: *Starts here* and *Ends here* change them, and a box that is wrong at some place can be moved there. This also works for a number plate, and without a search.
Your changes are kept when you search again.

**Faces can be missed**, for example small, dark or half hidden ones. Watch the video before you share it: you are responsible for what you publish.
The search runs on your computer, the recordings are not changed or uploaded. Imported preview images are not blurred.

**Improve an existing route:** *Open route (XML, EPM)* on the start screen or in the *File* menu, or drop the XML file onto the window. Texts, details, preview image,
elevation profile and the match of picture and place can be changed without encoding the video again. New cuts, another start or end, or another video format need a new export
into another folder. The id of the route stays the same, so Incyclist knows that it is the same route. Before the original files are replaced the app asks. Only routes in the
`<gpx-import>` format with a GPX file can be opened, and routes without positions in the older `<kwt>` format.

**Convert an EPM/EPP route:** open the EPM file in the same way. The EPP file (version 7) has to be next to it. The export writes an XML file for Incyclist, a preview image and the video as MP4.
AVI videos are always converted, an MP4 can stay as it is. The original files are never changed.
- If the EPM file contains positions, the route becomes a normal one with map, cuts, elevation profile and everything else.
- Without positions there is no map and nothing can be cut. Distance, speed and elevation are taken over unchanged. You can change title, texts, copyright, licence, preview image and export settings.

Every change is saved automatically. If you begin something else, the last five unfinished projects are offered on the start screen.

### Into Incyclist

*Install into Incyclist* (in *Export*) gives a finished route to the Incyclist app on the same computer. Nothing is copied: Incyclist plays the video from the folder that you exported to,
on this computer, on a USB drive or in your network, so do not move or delete it. If Incyclist is closed, or during a ride, it takes the route over later. It has to be up to date and must have been opened once.
- Incyclist changes only when you want it. After a change *Update in Incyclist* writes the files again and tells Incyclist. Your rides and settings of the route stay.
- The app never writes over a video that Incyclist uses. If it has to be encoded again in the same folder, the new one is called `…_v2.mp4`. *Replace*: Incyclist changes to it, then the old one is deleted.
  *Keep both*: Incyclist stays with the old one until you update it. Another computer that plays the old video from the same folder is not noticed.
- As long as the route is in Incyclist its files keep their names, also if you change the title.
- From the settings of Incyclist the app only takes the folder for videos, to suggest it for the export.

Do you ride on another computer? Import the exported folder in Incyclist there.

Keys: `Space` play, `←`/`→` 1 s (`Shift` 10 s, `Alt` 1 frame), `I`/`O` start/end of a video (*Choose videos*) or of the selection (*Edit*), `X` cut out, `S` new video from the selection, `T` add an info text (*Edit*), `N`/`Shift+N` next/previous blur and `B` blur here (*Privacy*), `Ctrl/Cmd+Z` undo.

The installers are not signed. macOS: after the first attempt to open the app, allow it in *System Settings → Privacy & Security*.
Windows: *More info → Run anyway*. Linux: make the AppImage executable. At every start it
updates its entry in the app menu (`~/.local/share/applications/incyclist-video-studio.desktop`), so that it has an icon and can be pinned to the dock.
To remove the app, delete the AppImage: the entry disappears from the menu.

Recordings and videos never leave the computer. Video Studio sends usage data: versions of app and operating system, a random number of the installation, features used and how long they took,
format and size of the videos, encoder, errors and crashes. File names and folders, GPS positions, titles, info texts and the name of the copyright holder are never sent, and are removed from error messages.
A notice at the first start explains it, nothing is sent before you have closed it. *Help → Usage data …* turns it off.

To use another log collector, or none at all, start the app with `--log-server=https://logs.example.org` or `--log-server=off`. To keep it that way, add `"server": "off"` (or the address) to
`usage.json` in the folder of the app (Windows `%APPDATA%`, macOS `~/Library/Application Support`, Linux `~/.config`, then `Incyclist Video Studio`), while the app is closed. The events are sent to `<address>/api/v1/log`.

The models that find faces are loaded from the GitHub pages of their makers (only if you turn it on). The map loads tiles from OpenStreetMap, matching to the road loads the roads of the area from there (only when you use it), and the terrain model (only if selected) from the AWS Terrain Tiles.

## Good to know

- Export has no sound: Incyclist changes the playback speed all the time.
- Output is H.264 with 24–30 fps and one key frame per second unless you choose something else, always without B-frames.
- H.265 and AV1 files are smaller, but not every device can play them. Try a short video in Incyclist first.
- AV1 needs an ffmpeg with SVT-AV1 or libaom. With libaom, which is what the “essentials” build for Windows has, the files are about a quarter larger than with SVT-AV1.
- Incyclist calculates distances and speeds from the exported GPX file, so that file contains the cleaned positions, one point per second of the video,
  and its time is the time within the video. Keep it next to the XML.
- At a cut marker (`<cut time="…"/>`) Incyclist closes the gap in the distance. Without a marker it takes them as ridden
  within one second, so Video Studio spreads the few metres of a short cut over the seconds around it.
- Colours: orange needs a decision, blue is a video, grey is a recording or a stop, and the profile has the slope colours of Incyclist.
- Stops, cuts and corrections belong to the time of the ride. After a new reference point the automatic stops are searched again, your own changes stay.
- For HEVC recordings (GoPro Hero 6 and later, depending on the resolution) a small preview copy is created first. If the `.LRV` files of the camera are next
  to the recordings, they are used instead.

## Development

```
npm install
npx install-electron   # downloads Electron, npm install does not do it. Without it: "Electron uninstall"
npm run testdata   # simulated ride with known truth: videos + bad GPX, in testdata/
npm run dev        # sends no usage data. To see it: npm run dev -- -- --log-server=http://localhost:4000
npm test           # includes a complete export that is loaded with the parser of incyclist-services
npm run build && node test/ui.mjs && node test/ui-videos.mjs && node test/ui-incyclist.mjs && node test/ui-usage.mjs && node test/ui-gps.mjs && node test/ui-privacy.mjs && node test/ui-epm.mjs   # drive the real app
npm run dist       # installer for this computer
```

The models that find faces are not part of the installers, the app loads them from their makers (`src/core/addon.ts`). ONNX Runtime, which runs them, is part of the
installers. To use it with `npm run dev`, load it once with `node scripts/runtime.mjs`.
`node scripts/check-models.mjs` checks that the models can still be loaded, and whether there are newer versions or known vulnerabilities.

`src/core` has the calculations without any dependency on Electron or the DOM, `src/main` files, ffmpeg and export, `src/renderer` the React user interface.
Optional: put the samples of [gpmf-parser](https://github.com/gopro/gpmf-parser/tree/main/samples) into `testdata/gopro` to test with real GoPro files.

License: MIT. [ffmpeg](https://ffmpeg.org) is a separate program with its own license. It is not part of the installers.
The installers contain [ONNX Runtime](https://github.com/microsoft/onnxruntime) (MIT) with its license. The models are not part of this project, users load them from their makers:
[YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet) (MIT) finds faces, [YOLOX](https://github.com/Megvii-BaseDetection/YOLOX) (Apache 2.0) finds people.
