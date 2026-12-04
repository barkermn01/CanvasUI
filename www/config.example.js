const Config = {
    // Project name (shown in the editor and used as the default export filename)
    Name: "",

    // Overlay canvas dimensions
    CanvasWidth: 1920,
    CanvasHeight: 1080,

    // Streamer.bot WebSocket connection settings
    StreamerBot: {
        host: "127.0.0.1",
        port: 24585,
        endpoint: "/"
    },

    // Your Twitch channel info
    ChannelName: "YourChannelName",
    TwitchID: "YourTwitchID",

    // Modules are rendered in order of top to bottom ("scene" must stay last)
    Modules: [
        "chat",
        "emote",
        "audiovisualiser",
        "webcam",
        "image",
        "video",
        "pngtuber",
        "steeringwheel",
        "gamepaddpad",
        "gamepadbuttons",
        "clock",
        "spritesheet",
        "viewercount",
        "alert",
        "goalbar",
        "countdown",
        "bitcollector",
        "eventticker",
        "hypetrain",
        "poll",
        "shoutout",
        "scene"
    ],

    // Scene system — a single empty Default scene (blank slate)
    DefaultScene: "Default",
    Scenes: {
        "Default": {
            obsScene: "",
            transition: { type: "fade", duration: 0.5 },
            modules: {}
        }
    },

    // Bot usernames to filter from chat display
    Bots: [
        "Nightbot",
        "StreamElements",
        "Moobot",
        "StreamLabs",
        "Botisimo",
        "PhantomBot",
        "WizeBot",
        "CommanderRoot",
        "AutomodBot",
        "RaidShield",
        "StreamerBot",
        "Fossabot",
        "MEE6"
    ],

    // Audio Visualiser settings
    AudioVisualiser: {
        direction: "right-left",
        mirrored: true,
        barWidth: 5,
        barHeight: 5,
        barSpacing: 2,
        backgroundColor: "transparent",
        area: {
            left: "0",
            right: "0",
            top: "0",
            bottom: null,
            height: "80px"
        },
        colors: {
            mode: "levels",
            level1: "#67136f",
            level2: "#5c3886",
            level3: "#885ab4",
            level4: "#885ab4"
        }
    },

    // Emote animation settings
    emote: {
        AnimationTime: { Min: 10, Max: 20 },
        Speed: { Min: 100, Max: 300 },
        RandomDirectionsFromStart: true
    },

    // Chat display settings
    chat: {
        BeforeCanvas: true,
        hideBots: true,
        hideMessageStartingWith: ["!"],
        ExtendedEmotesServices: {
            BTTV: true,
            FFZ: true
        },
        MessageArea: {
            width: "100%",
            height: "100%",
            top: "0%",
            right: "0%",
            bottom: "0%",
            left: "0%"
        },
        AutoHide: {
            enabled: false,
            time: 60,
            animation: "slide",
            direction: "left"
        },
        ChatBoxes: {
            ShowBadges: true,
            BadgeSettings: { width: 24, height: 24 },
            HideSpecificBadges: [],
            ShowEmotes: true,
            UserColon: true,
            NewMessages: "below",
            position: "bottom",
            animationType: "fade",
            messageStyle: {
                "overflow-wrap": "break-word"
            },
            style: {
                "border-radius": "3px",
                "margin-bottom": "3px",
                "padding": "8px",
                "color": "white",
                "font-family": "Arial, sans-serif"
            }
        },
        RemovedMessage: {
            hideMessage: false,
            Text: "Message was removed",
            color: "#FFFFFF",
            italics: true,
            bold: true
        }
    }
};
