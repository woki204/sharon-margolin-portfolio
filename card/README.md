# Sharon Margolin – Digital Business Card

A single-page, mobile-first business card in plain HTML, CSS and JavaScript. It has no build step and no dependencies.

```
index.html      markup (Hebrew RTL, with English labels marked LTR)
style.css       dark studio look, floor disc, floating icons, buttons
app.js          WebGL character compositing, idle/talking switch, vCard
vercel.json     cache headers for the videos
assets/
  idle.mp4      silent 16 s loop (packed: colour | alpha)
  talking.mp4   same loop with the voice-over, 26 s (packed: colour | alpha)
  avatar.jpg    photo embedded in the downloaded contact card
```

## Deploy to Vercel
1. Put this folder in a GitHub repo, or run `npx vercel` inside it.
2. Framework preset: **Other**. Leave the build command empty. The output directory is the project root.
3. Vercel serves the site over HTTPS automatically.

To test locally, run `npx serve .` and open the printed address. Don't open the file directly with `file://`, because the videos then can't be read into WebGL.

## How the transparency works
Each video is **packed**. It is twice as wide as the picture: the left half is the normal colour video and the right half is a black-and-white matte (white = person). `app.js` combines the two halves in WebGL, so the result is the person on a transparent background with soft, feathered edges. It works on iPhone Safari as well, which does not support transparent WebM. The canvas is shown at `opacity: 0.85`. No colour filters, scanlines or hologram effects are applied.

To make the mattes for a new video, run an AI background-removal model (such as ISNet or rembg) on every frame and put the matte to the right of the colour frame. Example with a folder of matte PNGs:

```
ffmpeg -i video.mp4 -framerate 24 -i masks/%04d.png \
  -filter_complex "[1:v]format=gray,format=yuv420p[m];[0:v][m]hstack" \
  -c:v libx264 -crf 20 -pix_fmt yuv420p -movflags +faststart idle.mp4
```

You can also use plain videos shot on a smooth, neutral background. Set `alphaMode: 'chroma'` in `app.js` and the background is keyed out live. The key colour is sampled from the frame corners.

## Switching between idle and talking
- `idle.mp4` loops silently, starting muted so phones allow autoplay.
- **Tap to Hear Me** starts `talking.mp4` from the beginning, with sound. The canvas switches to it only after its first frame is decoded, then crossfades over 380 ms, so there is no black flash.
- When `talking.mp4` ends, the idle video takes over again. Because the talking video is built from the idle loop, the idle video resumes at the matching frame (`resumeIdleInPhase`).
- About 6 seconds into the talking video, the **Save Contact** button pulses (`savePulseAt`).

## AR mode ("Put Me in Your Room")
- The button opens the phone's rear camera (`getUserMedia`, `facingMode: "environment"`, no audio) as a full-screen background, and places the character, the floor disc and the four icons on top of it at 85% opacity.
- **Before locking:** drag the character with a finger or the mouse, and use the slider to resize it from 0.4× to 1.8×. The point you drag is where the feet stand.
- **Lock Me Here** fixes the position and size, turns off dragging, hides the slider, and brings back **Tap to Hear Me**, **Save Contact** and the clickable icons. **Unlock / Adjust** reopens the controls. **✕** (or Esc) stops the camera and returns to the card.
- Without HTTPS, without a camera, or if permission is refused, a short message explains what to do and the card stays as it was.
- The camera only works on the real site (HTTPS, e.g. Vercel). Preview windows that block the camera show the fallback message.

## Contact card
**Save Contact** builds a vCard 3.0 file in the browser. It includes the name in English and Hebrew, the title, the mobile number, the website, Instagram, YouTube and WhatsApp, plus `avatar.jpg` embedded as base64. Long lines are folded at 75 bytes without splitting Hebrew characters. On iPhone and Android the file opens straight into the add-contact screen.

All settings (links, contact details, timings, fade length, alpha mode) are in the `CONFIG` object at the top of `app.js`. The social links themselves are in `index.html`.
