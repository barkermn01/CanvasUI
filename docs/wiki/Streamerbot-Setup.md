# Streamer.bot Setup

CanvasUI connects to Streamer.bot via WebSocket to receive chat messages, emote triggers, alerts and scene change notifications.

## Prerequisites

- [Streamer.bot](https://streamer.bot/) installed and running
- WebSocket Server enabled in Streamer.bot (Settings → WebSocket Server)
- For scene switching: Streamer.bot connected to OBS (Stream Apps → OBS Studio)

## Connecting

1. In Streamer.bot, go to **Settings → WebSocket Server**
2. Note the port (default: 24585)
3. In CanvasUI, go to **Settings → Streamer.bot**
4. Set the port to match
5. The overlay connects automatically when loaded in OBS

## Import the CanvasUI Actions

Every release includes `StreamerBot-Import.txt` (also in the root of the repository). Importing it sets up everything CanvasUI needs:

1. Open `StreamerBot-Import.txt` and copy its contents
2. In Streamer.bot, click **Import** in the top bar and paste the text
3. Import everything. The actions appear in a **CanvasUI** group

It adds these actions:

| Action | What it does |
|--------|--------------|
| On Start Up | Runs when Streamer.bot starts |
| Chat Message | Sends Twitch and Kick chat messages to the chat module |
| Message Deleted | Removes a deleted message |
| Remove User Message | Removes a user's messages on timeout or ban |
| Clear Chat | Clears the chat module |
| OBSSceneChange | Switches the overlay's scene when OBS changes scene |
| Start Timer / Stop Timer / Reset Timer | Control the countdown module |
| Bit Collector Burst / Bit Collector Reset | Control the bit collector |
| CUI Shoutout / TriggerTwitchShoutout | Show a shoutout card |

Many modules (alerts, event ticker, goal bar, hype train, polls, viewer count) don't need an action at all: they subscribe to Streamer.bot's native Twitch and Kick events directly.

## Message Formats

Actions talk to CanvasUI by broadcasting JSON over the WebSocket (`CPH.WebsocketBroadcastJson`). `Module` picks the module and `Data` is passed to it. You only need these if you're writing your own actions.

### Chat Messages

```json
{
    "Module": "chat",
    "Data": {
        "Type": "MessageAdded",
        "ID": "message-id",
        "DisplayName": "Username",
        "DisplayNameColor": "#ff0000",
        "Message": "Hello world!",
        "Emotes": [],
        "Badges": [],
        "Platform": "twitch",
        "UserId": "12345"
    }
}
```

### Emote Triggers

To trigger a bouncing emote on screen:

```json
{
    "Module": "emote",
    "Data": {
        "imageUrl": "https://cdn.betterttv.net/emote/abc123/3x"
    }
}
```

### Message Removal

When a message is deleted:

```json
{
    "Module": "chat",
    "Data": {
        "Type": "MessageRemoved",
        "ID": "message-id-to-remove"
    }
}
```

### Clear Chat

```json
{
    "Module": "chat",
    "Data": {
        "Type": "ClearChat"
    }
}
```

### Timeout/Ban User (Remove All Their Messages)

```json
{
    "Module": "chat",
    "Data": {
        "Type": "MessageRemoveUser",
        "UserId": "user-id"
    }
}
```

## Scene Switching

The imported **OBSSceneChange** action handles this. Each CanvasUI scene has an **OBS Scene** name (in the Properties panel when no module is selected, saved as `obsScene`):

```javascript
Scenes: {
    "Gaming": {
        obsScene: "My Gaming Scene",  // Must match your OBS scene name exactly
        ...
    }
}
```

When OBS changes scene, Streamer.bot sends the scene name, and CanvasUI switches to the scene whose `obsScene` matches. If none match, it tries a CanvasUI scene with that exact name, and otherwise falls back to the default scene.

### Setting It Up by Hand

If you'd rather not import the actions:

1. In Streamer.bot, create a new **Action**
2. Add a trigger: **OBS → Scene Changed**
3. Add a sub-action: **Core → C# → Execute C# Code**
4. Paste this code:

```csharp
using System;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

public class CPHInline
{
    public bool Execute()
    {
        // Streamer.bot passes the new scene as "obs.sceneName" (older versions used "scene")
        string sceneName = args.ContainsKey("obs.sceneName") ? args["obs.sceneName"].ToString()
                         : args.ContainsKey("scene") ? args["scene"].ToString()
                         : string.Empty;
        if (string.IsNullOrEmpty(sceneName)) return false;

        JObject jObj = new JObject
        {
            ["Module"] = "scene",
            ["Data"] = new JObject
            {
                ["Type"] = "SceneChange",
                ["Scene"] = sceneName
            }
        };

        CPH.WebsocketBroadcastJson(JsonConvert.SerializeObject(jObj));
        return true;
    }
}
```

### If the Scene Doesn't Change

Check Streamer.bot's **Action History** when you switch scene in OBS:
- If **OBSSceneChange** didn't run, Streamer.bot isn't receiving the scene change from OBS. Check its OBS connection.
- If it ran, check the `obsScene` names match exactly, and open the overlay URL in a regular browser with DevTools (F12) to look for `Scene switched to:` in the console.
