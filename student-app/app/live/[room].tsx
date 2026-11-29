import { Ionicons } from "@expo/vector-icons";
import {
  AndroidAudioTypePresets,
  AudioSession,
  LiveKitRoom,
  VideoTrack,
  isTrackReference,
  useConnectionState,
  useLocalParticipant,
  useRemoteParticipants,
  useTracks,
} from "@livekit/react-native";
import { useKeepAwake } from "expo-keep-awake";
import { router, useLocalSearchParams } from "expo-router";
import { ConnectionState, ParticipantEvent, Track, type LocalVideoTrack, type Participant } from "livekit-client";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  BackHandler,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WEB_URL } from "@/src/components/community/post-card";
import { AppText, Avatar } from "@/src/components/ui";
import { ensureCallPermissions, formatDuration, type CallMedia } from "@/src/lib/calls";
import { useAuth } from "@/src/lib/auth";
import { notify } from "@/src/lib/feedback";
import { supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";

const RED = "#EF4444";
const GLASS = "rgba(255,255,255,0.16)";
const GREEN = "#22C55E";

function leave() {
  if (router.canGoBack()) router.back();
  else router.replace("/(tabs)");
}

export default function LiveRoomScreen() {
  const { room, mode, title } = useLocalSearchParams<{ room: string; mode?: string; title?: string }>();
  const roomName = String(room || "");
  const media: CallMedia = mode === "voice" ? "voice" : "video";
  const headline = String(title || "Live session");
  const colors = useTheme();
  const { user } = useAuth();
  const insets = useSafeAreaInsets();

  const [conn, setConn] = useState<{ token: string; url: string; host: boolean } | null>(null);
  const [audioReady, setAudioReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useKeepAwake();

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => true);
    return () => sub.remove();
  }, []);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setConn(null);

    void (async () => {
      try {
        if (!roomName) throw new Error("Missing room name.");
        const allowed = await ensureCallPermissions(media);
        if (!allowed) {
          throw new Error(
            media === "video"
              ? "Allow camera and microphone access in settings."
              : "Allow microphone access in settings.",
          );
        }

        await AudioSession.configureAudio({
          android: {
            preferredOutputList:
              media === "video"
                ? ["bluetooth", "headset", "speaker", "earpiece"]
                : ["bluetooth", "headset", "earpiece", "speaker"],
            audioTypeOptions: AndroidAudioTypePresets.communication,
          },
          ios: { defaultOutput: media === "video" ? "speaker" : "earpiece" },
        });
        await AudioSession.startAudioSession();
        if (!cancelled) setAudioReady(true);

        const { data: sessionData } = await supabase.auth.getSession();
        const accessToken = sessionData.session?.access_token;
        if (!accessToken) throw new Error("Sign in first.");

        const res = await fetch(`${WEB_URL}/api/livekit/token`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({
            roomName,
            audioOnly: media === "voice",
            canPublish: true,
          }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          token?: string;
          url?: string;
          host?: boolean;
          error?: string;
        };
        if (!res.ok || !json.token || !json.url) {
          throw new Error(json.error || "Could not connect to live room.");
        }
        if (!cancelled) {
          setConn({
            token: json.token,
            url: json.url.replace(/^https:\/\//i, "wss://").replace(/^http:\/\//i, "ws://"),
            host: Boolean(json.host),
          });
        }
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Could not join live session.");
        }
      }
    })();

    return () => {
      cancelled = true;
      void AudioSession.stopAudioSession().catch(() => undefined);
    };
  }, [roomName, media, attempt]);

  function openInBrowser() {
    const url = `${WEB_URL}/live/${encodeURIComponent(roomName)}?mode=${media}`;
    void Linking.openURL(url);
  }

  if (error) {
    return (
      <View style={[styles.fill, styles.center, { backgroundColor: colors.heroBg, paddingTop: insets.top, paddingHorizontal: 28 }]}>
        <Ionicons name="cloud-offline-outline" size={42} color="rgba(255,255,255,0.75)" />
        <AppText size={19} weight="700" style={{ color: "#fff", marginTop: 14, textAlign: "center" }}>
          Couldn't join live room
        </AppText>
        <AppText size={14} style={{ color: "rgba(255,255,255,0.75)", marginTop: 6, textAlign: "center" }}>
          {error}
        </AppText>
        <View style={{ flexDirection: "row", gap: 24, marginTop: 28 }}>
          <RoundBtn icon="close" color={GLASS} size={58} onPress={leave} label="Leave" />
          <RoundBtn icon="refresh" color={colors.accent} iconColor={colors.onAccent} size={58} onPress={() => setAttempt((n) => n + 1)} label="Retry" />
          <RoundBtn icon="open-outline" color={GLASS} size={58} onPress={openInBrowser} label="Web" />
        </View>
      </View>
    );
  }

  if (!conn || !audioReady) {
    return (
      <View style={[styles.fill, styles.center, { backgroundColor: colors.heroBg, paddingTop: insets.top }]}>
        <ActivityIndicator color="#fff" />
        <AppText size={14} style={{ color: "rgba(255,255,255,0.75)", marginTop: 12 }}>
          Joining {headline}…
        </AppText>
      </View>
    );
  }

  return (
    <LiveKitRoom
      serverUrl={conn.url}
      token={conn.token}
      connect
      audio
      video={media === "video"}
      options={{ adaptiveStream: { pixelDensity: "screen" }, dynacast: true }}
      onError={(e) => setError(e.message)}
    >
      <LiveStage
        headline={headline}
        media={media}
        myId={user?.id ?? ""}
        topInset={insets.top}
        bottomInset={insets.bottom}
      />
    </LiveKitRoom>
  );
}

function useSourceOn(p: Participant | undefined, source: Track.Source) {
  const read = () => {
    const pub = p?.getTrackPublication(source);
    return !!pub && !pub.isMuted && !!pub.track;
  };
  const [on, setOn] = useState(read);
  useEffect(() => {
    if (!p) return setOn(false);
    const update = () => setOn(read());
    update();
    const events = [
      ParticipantEvent.TrackMuted,
      ParticipantEvent.TrackUnmuted,
      ParticipantEvent.TrackPublished,
      ParticipantEvent.TrackUnpublished,
      ParticipantEvent.TrackSubscribed,
      ParticipantEvent.TrackUnsubscribed,
      ParticipantEvent.LocalTrackPublished,
      ParticipantEvent.LocalTrackUnpublished,
    ];
    const emitter = p as unknown as { on: (e: string, f: () => void) => void; off: (e: string, f: () => void) => void };
    events.forEach((e) => emitter.on(e, update));
    return () => {
      events.forEach((e) => emitter.off(e, update));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p, source]);
  return on;
}

function useSpeaking(p: Participant | undefined) {
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => {
    if (!p) return setSpeaking(false);
    setSpeaking(p.isSpeaking);
    const h = (v: boolean) => setSpeaking(v);
    p.on(ParticipantEvent.IsSpeakingChanged, h);
    return () => {
      p.off(ParticipantEvent.IsSpeakingChanged, h);
    };
  }, [p]);
  return speaking;
}

function LiveStage({
  headline,
  media,
  myId,
  topInset,
  bottomInset,
}: {
  headline: string;
  media: CallMedia;
  myId: string;
  topInset: number;
  bottomInset: number;
}) {
  const colors = useTheme();
  const { width } = useWindowDimensions();
  const state = useConnectionState();
  const remote = useRemoteParticipants();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled } = useLocalParticipant();
  const cameras = useTracks([{ source: Track.Source.Camera, withPlaceholder: true }]);
  const [speaker, setSpeaker] = useState(media === "video");
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [startedAt] = useState(() => Date.now());
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const t = setInterval(() => setElapsed(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    return () => clearInterval(t);
  }, [startedAt]);

  const applySpeaker = useCallback(async (on: boolean) => {
    try {
      if (Platform.OS === "android") {
        const outputs = await AudioSession.getAudioOutputs();
        const wanted = on ? "speaker" : outputs.includes("earpiece") ? "earpiece" : "default";
        await AudioSession.selectAudioOutput(wanted);
      } else {
        await AudioSession.selectAudioOutput(on ? "force_speaker" : "default");
      }
    } catch {
      // ignore if unsupported
    }
  }, []);

  useEffect(() => {
    if (state === ConnectionState.Connected) void applySpeaker(media === "video");
  }, [state, media, applySpeaker]);

  async function toggleMic() {
    try {
      await localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled);
    } catch {
      notify("Microphone", "Couldn't change microphone.");
    }
  }

  async function toggleCamera() {
    try {
      if (!isCameraEnabled && !(await ensureCallPermissions("video"))) {
        notify("Camera needed", "Allow camera access in settings.");
        return;
      }
      await localParticipant.setCameraEnabled(!isCameraEnabled);
      if (!isCameraEnabled) setSpeaker(true);
    } catch {
      notify("Camera", "Couldn't toggle camera.");
    }
  }

  async function flip() {
    const next = facing === "user" ? "environment" : "user";
    try {
      const track = localParticipant.getTrackPublication(Track.Source.Camera)?.track as LocalVideoTrack | undefined;
      await track?.restartTrack({ facingMode: next });
      setFacing(next);
    } catch {
      notify("Camera", "Couldn't flip camera.");
    }
  }

  function toggleSpeaker() {
    const next = !speaker;
    setSpeaker(next);
    void applySpeaker(next);
  }

  const participants: Participant[] = [...remote, localParticipant].filter(Boolean);
  const camByIdentity = (id: string) => cameras.find((c) => c.participant.identity === id);
  const cols = participants.length <= 2 ? 1 : 2;
  const tileW = (width - 16 - (cols - 1) * 10) / cols;
  const tileH = cols === 1 ? 260 : tileW * 1.15;
  const hasAnyVideo = cameras.some((c) => c.publication && !c.publication.isMuted);
  const status =
    state === ConnectionState.Connecting
      ? "Connecting…"
      : state === ConnectionState.Reconnecting || state === ConnectionState.SignalReconnecting
        ? "Reconnecting…"
        : `${participants.length} in room · ${formatDuration(elapsed)}`;

  return (
    <View style={[styles.fill, { backgroundColor: hasAnyVideo ? "#000" : colors.heroBg }]}>
      <View pointerEvents="none" style={[styles.top, { paddingTop: topInset + 14 }]}>
        <AppText size={19} weight="700" numberOfLines={1} style={styles.shadowText}>
          {headline}
        </AppText>
        <AppText size={13} weight="600" style={[styles.shadowText, { opacity: 0.88, marginTop: 2 }]}>
          {status}
        </AppText>
      </View>

      <ScrollView
        contentContainerStyle={{
          paddingTop: topInset + 74,
          paddingBottom: bottomInset + 128,
          paddingHorizontal: 8,
          flexDirection: "row",
          flexWrap: "wrap",
          gap: 10,
        }}
      >
        {participants.map((p) => (
          <ParticipantTile
            key={p.identity || (p.isLocal ? myId : "peer")}
            participant={p}
            camera={camByIdentity(p.identity)}
            mirror={p.isLocal && facing === "user"}
            style={{ width: tileW, height: tileH }}
          />
        ))}
      </ScrollView>

      <View
        style={[
          styles.controls,
          { paddingBottom: bottomInset + 18, backgroundColor: hasAnyVideo ? "rgba(0,0,0,0.4)" : "transparent" },
        ]}
      >
        <RoundBtn
          icon={speaker ? "volume-high" : "volume-low"}
          color={speaker ? "#fff" : GLASS}
          iconColor={speaker ? "#1b1530" : "#fff"}
          onPress={toggleSpeaker}
          label="Speaker"
        />
        <RoundBtn
          icon={isCameraEnabled ? "videocam" : "videocam-off"}
          color={isCameraEnabled ? "#fff" : GLASS}
          iconColor={isCameraEnabled ? "#1b1530" : "#fff"}
          onPress={toggleCamera}
          label="Video"
        />
        {isCameraEnabled ? <RoundBtn icon="camera-reverse" color={GLASS} onPress={flip} label="Flip" /> : null}
        <RoundBtn
          icon={isMicrophoneEnabled ? "mic" : "mic-off"}
          color={isMicrophoneEnabled ? GLASS : "#fff"}
          iconColor={isMicrophoneEnabled ? "#fff" : "#1b1530"}
          onPress={toggleMic}
          label={isMicrophoneEnabled ? "Mute" : "Unmute"}
        />
        <RoundBtn icon="call" color={RED} rotate onPress={leave} label="Leave" />
      </View>
    </View>
  );
}

function ParticipantTile({
  participant,
  camera,
  mirror,
  style,
}: {
  participant: Participant;
  camera: ReturnType<typeof useTracks>[number] | undefined;
  mirror: boolean;
  style: object;
}) {
  const videoOn = useSourceOn(participant, Track.Source.Camera);
  const micOn = useSourceOn(participant, Track.Source.Microphone);
  const speaking = useSpeaking(participant);
  const label = participant.isLocal ? "You" : participant.name || "Member";

  return (
    <View style={[styles.tile, style, { borderColor: speaking ? GREEN : "transparent" }]}>
      {videoOn && camera && isTrackReference(camera) ? (
        <VideoTrack trackRef={camera} style={styles.fill} objectFit="cover" mirror={mirror} zOrder={0} />
      ) : (
        <View style={[styles.fill, styles.center]}>
          <Avatar label={label} size={74} />
        </View>
      )}
      <View style={styles.tileLabel}>
        {!micOn ? <Ionicons name="mic-off" size={13} color="#fff" /> : null}
        <AppText size={12} weight="600" numberOfLines={1} style={{ color: "#fff", flexShrink: 1 }}>
          {label}
        </AppText>
      </View>
    </View>
  );
}

function RoundBtn({
  icon,
  color,
  iconColor = "#fff",
  size = 56,
  rotate,
  label,
  onPress,
  disabled,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  iconColor?: string;
  size?: number;
  rotate?: boolean;
  label?: string;
  onPress?: () => void;
  disabled?: boolean;
}) {
  return (
    <View style={{ alignItems: "center", gap: 6 }}>
      <Pressable
        onPress={onPress}
        disabled={disabled}
        accessibilityLabel={label}
        style={({ pressed }) => [
          styles.round,
          { width: size, height: size, borderRadius: size / 2, backgroundColor: color, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 },
        ]}
      >
        <Ionicons
          name={icon}
          size={Math.round(size * 0.42)}
          color={iconColor}
          style={rotate ? { transform: [{ rotate: "135deg" }] } : undefined}
        />
      </Pressable>
      {label ? (
        <AppText size={12} weight="600" style={{ color: "rgba(255,255,255,0.85)" }}>
          {label}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { alignItems: "center", justifyContent: "center" },
  top: { position: "absolute", top: 0, left: 0, right: 0, alignItems: "center", paddingHorizontal: 28, zIndex: 2 },
  shadowText: {
    color: "#fff",
    textShadowColor: "rgba(0,0,0,0.45)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  controls: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: "row",
    justifyContent: "center",
    gap: 14,
    paddingTop: 16,
    paddingHorizontal: 12,
  },
  round: { alignItems: "center", justifyContent: "center" },
  tile: {
    borderRadius: 16,
    overflow: "hidden",
    backgroundColor: "rgba(255,255,255,0.1)",
    borderWidth: 3,
  },
  tileLabel: {
    position: "absolute",
    left: 8,
    bottom: 8,
    maxWidth: "88%",
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    backgroundColor: "rgba(0,0,0,0.5)",
  },
});
