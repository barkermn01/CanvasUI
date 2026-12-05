# Troubleshooting

## Installing

### macOS says the app can't be opened
The macOS builds aren't notarised yet. Right-click the app and choose **Open**, or go to **System Settings → Privacy & Security** and click **Open Anyway**.

### Windows SmartScreen warning
The Windows installer isn't code-signed yet. Click **More info → Run anyway**.

## Server Issues

### "Port in use" error
Another instance of CanvasUI (or another app) is using port 31589.
- Close the other instance
- Or change the port in Settings → Server

### Can't connect from OBS
- Make sure the server shows a green dot in the toolbar
- Copy the URL from the editor (click the server status, or **Settings → Server → 📋**) rather than typing it, so the port and parameters are right
- Check your firewall isn't blocking the connection

### ⚠️ Warning icon in toolbar
You're editing a config file that isn't in the server's webroot. Saves won't update the overlay. Open the correct config file or change the server webroot in Settings → Server.

## Editor Issues

### Can't click modules behind other modules
Click the module in the **Layers** panel instead, or use the layer order buttons to move it.

### Drag and drop not working on canvas
Make sure you're dragging from the Media panel or Modules palette. The cursor should show a copy icon when over the canvas.

### Undo requires multiple Ctrl+Z
This can happen if a single action creates multiple state changes. Most operations are batched correctly, but some edge cases may require two undos.

### Settings not saving
Settings are saved to the config file. Make sure you click **💾 Save** (or press Ctrl+S) after making changes in the Settings panel.

## Projects (Import, Export, Reset)

### Import says the project failed its integrity check
One or more files in the `.cuproj` don't match the checksums it was exported with, or extra files were added. The file was changed after export or damaged in transfer. Ask for a fresh export.

### "Unverified Project" warning on import
The project wasn't signed with a developer certificate. That's normal for most exports. Only continue if you trust where the file came from.

### Import is refused because a module is missing
The project uses a built-in module your version of CanvasUI doesn't have, because it was made with a newer version. Update CanvasUI and import again.

### Export, backup, import or reset says a custom module has no `.cumod` package
That module was copied into the modules folder by hand, so there's no signed package to bundle. In **Settings → Modules**, export it as a `.cumod` and install that file, or remove the module from your scenes and module list.

### Getting a setup back after an import or reset
A backup is saved automatically before every import and reset. The last 10 are in the `backups/` folder of your CanvasUI data. Import one with **Settings → Project → Import Project**.

## Overlay Issues

### Chat not showing
- Verify Streamer.bot is running and WebSocket is enabled
- Check the port matches between Streamer.bot and your config
- Make sure the CanvasUI actions are imported in Streamer.bot (see [[Streamerbot Setup]])
- Make sure `chat` is in your `Modules` list
- Check the browser console (F12 in a regular browser) for connection errors

### Emotes not appearing
- Streamer.bot needs to send the emote trigger action
- Make sure `emote` is in your `Modules` list

### Audio Visualiser blank
- The OBS URL must include `allowaudio=true` (the copied URL does)
- An **Audio Device** must be set (in **Settings → Audio Visualiser**, or overridden on that visualiser in Properties) and exactly match your audio device; see [[Audio Visualiser]]
- Microphone permission must be granted
- Audio must be playing through that device

### Scene not switching
- The **OBS Scene** name (`obsScene`) must exactly match the OBS scene name
- Make sure `scene` is in your `Modules` list
- Check Streamer.bot's Action History to see whether **OBSSceneChange** runs when you switch scene. If it doesn't, Streamer.bot isn't getting the scene change from OBS
- Open the overlay URL in a regular browser with DevTools (F12) and look for `Scene switched to:` in the console. The editor's own DevTools don't show the overlay

### Overlay not updating after save
- Check the server is running (green dot)
- The live reload WebSocket must be connected
- Make sure the OBS URL includes `ENABLE_OBS_WEBSOCKET_DEBUG=1` (the copied URL does)
- Try clicking the 🔄 reload button in the toolbar

## Performance

### Overlay lagging
- Reduce the number of active modules
- Lower the audio visualiser bar count (increase `barWidth` or `barSpacing`)
- Disable BTTV/FFZ if not needed
- Use `allowClipping: false` to limit chat messages

### Editor slow
- Stop all simulations when not previewing
- Close unused panels
- Large media files (4K videos) may slow the preview

## Building from Source

### `npm ci` fails with "package.json and package-lock.json are not in sync"
The lockfile is missing peer dependencies, usually because your user npm config has `legacy-peer-deps=true`. `editor/.npmrc` turns it off for this project; run `npm install` in `editor/` and commit the updated `package-lock.json`. See [[Building from Source]].
