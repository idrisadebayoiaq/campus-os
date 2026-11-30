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
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  BackHandler,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText, Avatar } from "@/src/components/ui";
import {
  RING_SECONDS,
  answerCall,
  declineCall,
  endCall,
  ensureCallPermissions,
  fetchCallToken,
  formatDuration,
  getCall,
  type CallDetail,
  type CallMedia,
  type CallPerson,
} from "@/src/lib/calls";
import { notify } from "@/src/lib/feedback";
import { useAuth } from "@/src/lib/auth";
import { useRing } from "@/src/lib/ringtone";
import { liveChannel, supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";

const GREEN = "#22C55E";
const RED = "#EF4444";
const GLASS = "rgba(255,255,255,0.16)";

function leave() {
  if (router.canGoBack()) router.back();
  else router.replace("/(tabs)");
}

export default function CallScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useTheme();
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const [detail, setDetail] = useState<CallDetail | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const closing = useRef(false);

  useKeepAwake();

  const load = useCallback(async () => {
    if (!id) {
      setLoaded(true);
      return;
    }
    try {
      setDetail(await getCall(id));
    } catch {
      // keep what we have; the next refresh will try again
    }
    setLoaded(true);
  }, [id]);

  useEffect(() => {
    void load();
    if (!id) return;
    const channel = liveChannel(`call-${id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "call_sessions", filter: `id=eq.${id}` }, () => void load())
      .on("postgres_changes", { event: "*", schema: "public", table: "call_participants", filter: `call_id=eq.${id}` }, () => void load())
      .subscribe();
    // Realtime can drop on a bad network, so check in every few seconds as well.
    const poll = setInterval(() => void load(), 4000);
    return () => {
      clearInterval(poll);
      void supabase.removeChannel(channel);
    };
  }, [id, load]);

  const over = !!detail && (detail.status === "ended" || detail.status === "declined" || detail.status === "missed");
  const mine = detail?.my_status;
  const isCaller = detail?.my_role === "caller";
  const media: CallMedia = detail?.media_type ?? "voice";

  const incoming = !!detail && !over && mine === "ringing";
  const inCall = !!detail && !over && mine === "joined";
  const outgoingRinging = inCall && isCaller && detail?.status === "ringing";
  const canRejoin = !!detail && !over && !incoming && !inCall;

  useRing(incoming, "incoming");
  useRing(outgoingRinging, "outgoing");

  // The caller gives up when nobody picks up.
  useEffect(() => {
    if (!outgoingRinging || !detail || !id) return;
    const wait = RING_SECONDS * 1000 - (Date.now() - new Date(detail.created_at).getTime());
    const t = setTimeout(
      () => {
        void endCall(id).catch(() => undefined);
      },
      Math.max(1000, wait),
    );
    return () => clearTimeout(t);
  }, [outgoingRinging, detail, id]);

  // Show why the call is over for a moment, then close.
  useEffect(() => {
    if (!over || closing.current) return;
    closing.current = true;
    const t = setTimeout(leave, 1600);
    return () => clearTimeout(t);
  }, [over]);

  // Once a call is on, only the red button leaves it; a stray swipe must not drop you.
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => incoming || inCall);
    return () => sub.remove();
  }, [incoming, inCall]);

  async function accept() {
    if (!id || !detail || busy) return;
    setBusy(true);
    try {
      if (!(await ensureCallPermissions(detail.media_type))) {
        notify("Microphone needed", "Allow microphone (and camera for video) in your phone settings to answer.");
        return;
      }
      await answerCall(id);
      await load();
    } catch (e) {
      notify("Couldn't join the call", e instanceof Error ? e.message : "Try again.");
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function decline() {
    if (!id) return leave();
    try {
      await declineCall(id);
    } catch {
      // leaving anyway
    }
    leave();
  }

  async function hangUp() {
    if (!id) return leave();
    try {
      await endCall(id);
    } catch {
      // leaving anyway
    }
    leave();
  }

  const bg = colors.heroBg;

  if (!loaded) {
    return (
      <View style={[styles.fill, styles.center, { backgroundColor: bg }]}>
        <ActivityIndicator color="#fff" />
      </View>
    );
  }

  if (!detail) {
    return (
      <View style={[styles.fill, styles.center, { backgroundColor: bg, paddingTop: insets.top }]}>
        <Ionicons name="call" size={40} color="rgba(255,255,255,0.7)" />
        <AppText size={18} weight="700" style={{ color: "#fff", marginTop: 12 }}>
          This call isn’t available
        </AppText>
        <Pressable onPress={leave} style={[styles.textBtn]}>
          <AppText weight="700" style={{ color: "#fff" }}>
            Close
          </AppText>
        </Pressable>
      </View>
    );
  }

  const others = detail.participants.filter((p) => p.user_id !== user?.id);
  const headline = detail.is_group
    ? detail.title || (detail.kind === "class" ? "Class call" : detail.kind === "room" ? "Room call" : "Group call")
    : (others[0]?.name ?? "Student");
  const callerName = detail.participants.find((p) => p.role === "caller")?.name ?? "Someone";

  if (over) {
    const reason =
      detail.status === "declined"
        ? isCaller
          ? "Call declined"
          : "Call ended"
        : detail.status === "missed"
          ? isCaller
            ? "No answer"
            : "Missed call"
          : "Call ended";
    return (
      <View style={[styles.fill, styles.center, { backgroundColor: bg, paddingTop: insets.top }]}>
        <Avatar label={headline} size={96} uri={detail.is_group ? null : others[0]?.avatar_url} />
        <AppText size={22} weight="700" style={{ color: "#fff", marginTop: 18 }}>
          {headline}
        </AppText>
        <AppText size={15} style={{ color: "rgba(255,255,255,0.72)", marginTop: 6 }}>
          {reason}
        </AppText>
      </View>
    );
  }

  if (incoming) {
    return (
      <View style={[styles.fill, { backgroundColor: bg, paddingTop: insets.top + 36, paddingBottom: insets.bottom + 40 }]}>
        <View style={styles.centerCol}>
          <AppText size={14} weight="600" style={{ color: "rgba(255,255,255,0.72)", letterSpacing: 0.4 }}>
            {detail.is_group
              ? `${callerName} is calling ${headline}`
              : media === "video"
                ? "CampusOS video call"
                : "CampusOS voice call"}
          </AppText>
          <AppText size={30} weight="700" numberOfLines={2} style={{ color: "#fff", marginTop: 10, textAlign: "center" }}>
            {detail.is_group ? headline : callerName}
          </AppText>
          <AppText size={16} style={{ color: "rgba(255,255,255,0.72)", marginTop: 6 }}>
            {media === "video" ? "Incoming video call…" : "Incoming voice call…"}
          </AppText>
          <View style={{ marginTop: 44 }}>
            <Avatar
              label={detail.is_group ? headline : callerName}
              size={150}
              uri={detail.is_group ? null : detail.participants.find((p) => p.role === "caller")?.avatar_url}
            />
          </View>
        </View>
        <View style={styles.answerRow}>
          <View style={styles.answerCol}>
            <RoundBtn icon="call" color={RED} size={68} onPress={decline} rotate label="Decline" />
          </View>
          <View style={styles.answerCol}>
            <RoundBtn
              icon={media === "video" ? "videocam" : "call"}
              color={GREEN}
              size={68}
              onPress={accept}
              disabled={busy}
              label="Accept"
            />
          </View>
        </View>
      </View>
    );
  }

  if (canRejoin) {
    return (
      <View style={[styles.fill, styles.center, { backgroundColor: bg, paddingTop: insets.top, paddingHorizontal: 32 }]}>
        <Avatar label={headline} size={110} uri={detail.is_group ? null : others[0]?.avatar_url} />
        <AppText size={24} weight="700" style={{ color: "#fff", marginTop: 18, textAlign: "center" }}>
          {headline}
        </AppText>
        <AppText size={15} style={{ color: "rgba(255,255,255,0.72)", marginTop: 6, textAlign: "center" }}>
          {media === "video" ? "A video call is still going on" : "A voice call is still going on"}
        </AppText>
        <View style={{ flexDirection: "row", gap: 28, marginTop: 36 }}>
          <RoundBtn icon="close" color={GLASS} size={60} onPress={leave} label="Close" />
          <RoundBtn icon={media === "video" ? "videocam" : "call"} color={GREEN} size={60} onPress={accept} disabled={busy} label="Join" />
        </View>
      </View>
    );
  }

  return (
    <ConnectedCall
      callId={detail.id}
      detail={detail}
      media={media}
      headline={headline}
      myId={user?.id ?? ""}
      onHangUp={hangUp}
      topInset={insets.top}
      bottomInset={insets.bottom}
    />
  );
}

/* ------------------------------------------------------------- connected -- */

function ConnectedCall(props: {
  callId: string;
  detail: CallDetail;
  media: CallMedia;
  headline: string;
  myId: string;
  onHangUp: () => void;
  topInset: number;
  bottomInset: number;
}) {
  const { callId, media, onHangUp } = props;
  const colors = useTheme();
  const [conn, setConn] = useState<{ token: string; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [audioReady, setAudioReady] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setConn(null);
    void (async () => {
      try {
        await AudioSession.configureAudio({
          android: {
            preferredOutputList: media === "video" ? ["bluetooth", "headset", "speaker", "earpiece"] : ["bluetooth", "headset", "earpiece", "speaker"],
            audioTypeOptions: AndroidAudioTypePresets.communication,
          },
          ios: { defaultOutput: media === "video" ? "speaker" : "earpiece" },
        });
        await AudioSession.startAudioSession();
        if (!cancelled) setAudioReady(true);
        const next = await fetchCallToken(callId);
        if (!cancelled) setConn(next);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not connect the call.");
      }
    })();
    return () => {
      cancelled = true;
      void AudioSession.stopAudioSession().catch(() => undefined);
    };
  }, [callId, media, attempt]);

  if (error) {
    return (
      <View style={[styles.fill, styles.center, { backgroundColor: colors.heroBg, paddingHorizontal: 32 }]}>
        <Ionicons name="cloud-offline" size={42} color="rgba(255,255,255,0.75)" />
        <AppText size={18} weight="700" style={{ color: "#fff", marginTop: 14, textAlign: "center" }}>
          Couldn’t connect the call
        </AppText>
        <AppText size={14} style={{ color: "rgba(255,255,255,0.72)", marginTop: 6, textAlign: "center" }}>
          {error}
        </AppText>
        <View style={{ flexDirection: "row", gap: 28, marginTop: 32 }}>
          <RoundBtn icon="call" color={RED} size={60} rotate onPress={onHangUp} label="Hang up" />
          <RoundBtn icon="refresh" color={GLASS} size={60} onPress={() => setAttempt((n) => n + 1)} label="Try again" />
        </View>
      </View>
    );
  }

  if (!conn || !audioReady) {
    return (
      <View style={[styles.fill, styles.center, { backgroundColor: colors.heroBg }]}>
        <ActivityIndicator color="#fff" />
        <AppText size={14} style={{ color: "rgba(255,255,255,0.72)", marginTop: 12 }}>
          Connecting…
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
      <Stage {...props} />
    </LiveKitRoom>
  );
}

function useElapsed(since: string | null) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!since) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [since]);
  return since ? Math.max(0, (now - new Date(since).getTime()) / 1000) : 0;
}

/** Is this person's mic / camera actually on right now? Re-renders when it changes. */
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

function Stage({
  detail,
  media,
  headline,
  myId,
  onHangUp,
  topInset,
  bottomInset,
}: {
  callId: string;
  detail: CallDetail;
  media: CallMedia;
  headline: string;
  myId: string;
  onHangUp: () => void;
  topInset: number;
  bottomInset: number;
}) {
  const { width } = useWindowDimensions();
  const state = useConnectionState();
  const remote = useRemoteParticipants();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled } = useLocalParticipant();
  const cameras = useTracks([{ source: Track.Source.Camera, withPlaceholder: true }]);
  const [speaker, setSpeaker] = useState(media === "video");
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [stage, setStage] = useState({ w: width, h: 400 });
  const elapsed = useElapsed(detail.answered_at);

  const group = detail.is_group;
  const people = detail.participants;
  const other = people.find((p) => p.user_id !== myId);
  const remoteOf = (uid: string) => remote.find((r) => r.identity === uid);
  const cameraOf = (uid: string) => cameras.find((c) => c.participant.identity === uid);
  const localCam = cameras.find((c) => c.participant.isLocal);

  const peer = other ? remoteOf(other.user_id) : undefined;
  const peerVideoOn = useSourceOn(peer, Track.Source.Camera);
  const peerCam = other ? cameraOf(other.user_id) : undefined;
  const peerSpeaking = useSpeaking(peer);
  const myVideoOn = isCameraEnabled;

  const connecting = state === ConnectionState.Connecting;
  const reconnecting = state === ConnectionState.Reconnecting || state === ConnectionState.SignalReconnecting;
  const waiting = detail.status === "ringing" && detail.my_role === "caller";
  const status = reconnecting
    ? "Reconnecting…"
    : connecting
      ? "Connecting…"
      : waiting
        ? "Ringing…"
        : group
          ? `${remote.length + 1} in call · ${formatDuration(elapsed)}`
          : remote.length === 0
            ? "Connecting…"
            : formatDuration(elapsed);

  async function toggleMic() {
    try {
      await localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled);
    } catch {
      notify("Microphone", "Couldn’t change the microphone.");
    }
  }

  async function toggleCamera() {
    try {
      if (!isCameraEnabled && !(await ensureCallPermissions("video"))) {
        notify("Camera needed", "Allow camera access in your phone settings to use video.");
        return;
      }
      await localParticipant.setCameraEnabled(!isCameraEnabled);
      if (!isCameraEnabled) setSpeaker(true);
    } catch {
      notify("Camera", "Couldn’t turn the camera on.");
    }
  }

  async function flip() {
    const next = facing === "user" ? "environment" : "user";
    try {
      const track = localParticipant.getTrackPublication(Track.Source.Camera)?.track as LocalVideoTrack | undefined;
      await track?.restartTrack({ facingMode: next });
      setFacing(next);
    } catch {
      notify("Camera", "Couldn’t switch the camera.");
    }
  }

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
      // some phones don't allow switching mid-call
    }
  }, []);

  // Video calls start on the loudspeaker, voice calls at the ear.
  useEffect(() => {
    if (state === ConnectionState.Connected) void applySpeaker(media === "video");
  }, [state, media, applySpeaker]);

  function toggleSpeaker() {
    const next = !speaker;
    setSpeaker(next);
    void applySpeaker(next);
  }

  const showVideoStage = !group && (peerVideoOn || (myVideoOn && remote.length === 0));
  const darkStage = showVideoStage || (group && (myVideoOn || people.some((p) => cameraOf(p.user_id))));

  const onLayout = (e: LayoutChangeEvent) => setStage({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height });

  return (
    <View style={styles.fill}>
      <StageBackground dark={showVideoStage} />

      <View style={styles.fill} onLayout={onLayout}>
        {group ? (
          <GroupGrid
            people={people.filter((p) => p.status === "joined" || p.status === "ringing")}
            myId={myId}
            remoteOf={remoteOf}
            cameraOf={cameraOf}
            localCam={localCam}
            facing={facing}
            w={stage.w}
            h={stage.h}
            topInset={topInset}
            bottomInset={bottomInset}
          />
        ) : showVideoStage ? (
          <>
            {peerVideoOn && peerCam && isTrackReference(peerCam) ? (
              <VideoTrack trackRef={peerCam} style={styles.fill} objectFit="cover" zOrder={0} />
            ) : localCam && isTrackReference(localCam) ? (
              <VideoTrack trackRef={localCam} style={styles.fill} objectFit="cover" mirror={facing === "user"} zOrder={0} />
            ) : null}
            {peerVideoOn && myVideoOn && localCam && isTrackReference(localCam) ? (
              <View style={[styles.pip, { top: topInset + 76 }]}>
                <VideoTrack trackRef={localCam} style={styles.fill} objectFit="cover" mirror={facing === "user"} zOrder={1} />
              </View>
            ) : null}
          </>
        ) : (
          <View style={styles.centerCol}>
            <View style={[styles.speakRing, peerSpeaking && { borderColor: "rgba(255,255,255,0.85)" }]}>
              <Avatar label={other?.name ?? headline} size={140} uri={other?.avatar_url} />
            </View>
            {myVideoOn && localCam && isTrackReference(localCam) && remote.length > 0 ? (
              <View style={[styles.pip, { top: topInset + 76 }]}>
                <VideoTrack trackRef={localCam} style={styles.fill} objectFit="cover" mirror={facing === "user"} zOrder={1} />
              </View>
            ) : null}
          </View>
        )}
      </View>

      <View pointerEvents="none" style={[styles.top, { paddingTop: topInset + 14 }]}>
        <AppText size={20} weight="700" numberOfLines={1} style={styles.shadowText}>
          {headline}
        </AppText>
        <AppText size={14} weight="600" style={[styles.shadowText, { opacity: 0.9, marginTop: 2 }]}>
          {status}
        </AppText>
      </View>

      <View style={[styles.controls, { paddingBottom: bottomInset + 18 }, darkStage && { backgroundColor: "rgba(0,0,0,0.35)" }]}>
        <RoundBtn icon={speaker ? "volume-high" : "volume-low"} color={speaker ? "#fff" : GLASS} iconColor={speaker ? "#1b1530" : "#fff"} onPress={toggleSpeaker} label="Speaker" />
        <RoundBtn icon={isCameraEnabled ? "videocam" : "videocam-off"} color={isCameraEnabled ? "#fff" : GLASS} iconColor={isCameraEnabled ? "#1b1530" : "#fff"} onPress={toggleCamera} label="Video" />
        {isCameraEnabled ? <RoundBtn icon="camera-reverse" color={GLASS} onPress={flip} label="Flip" /> : null}
        <RoundBtn icon={isMicrophoneEnabled ? "mic" : "mic-off"} color={isMicrophoneEnabled ? GLASS : "#fff"} iconColor={isMicrophoneEnabled ? "#fff" : "#1b1530"} onPress={toggleMic} label={isMicrophoneEnabled ? "Mute" : "Unmute"} />
        <RoundBtn icon="call" color={RED} rotate onPress={onHangUp} label={group ? "Leave" : "End"} />
      </View>
    </View>
  );
}

function StageBackground({ dark }: { dark: boolean }) {
  const colors = useTheme();
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: dark ? "#000" : colors.heroBg }]} />;
}

/* ----------------------------------------------------------------- group -- */

function GroupGrid({
  people,
  myId,
  remoteOf,
  cameraOf,
  localCam,
  facing,
  w,
  h,
  topInset,
  bottomInset,
}: {
  people: CallPerson[];
  myId: string;
  remoteOf: (uid: string) => Participant | undefined;
  cameraOf: (uid: string) => ReturnType<typeof useTracks>[number] | undefined;
  localCam: ReturnType<typeof useTracks>[number] | undefined;
  facing: "user" | "environment";
  w: number;
  h: number;
  topInset: number;
  bottomInset: number;
}) {
  const gap = 8;
  const ordered = [...people.filter((p) => p.user_id !== myId), ...people.filter((p) => p.user_id === myId)];
  const n = Math.max(1, ordered.length);
  const cols = n <= 2 ? 1 : 2;
  const rows = Math.ceil(n / cols);
  const top = topInset + 74;
  const bottom = bottomInset + 130;
  const usableH = Math.max(200, h - top - bottom);
  const tileW = (w - gap * (cols + 1)) / cols;
  const tileH = rows <= 3 ? (usableH - gap * (rows - 1)) / rows : tileW * 1.2;

  return (
    <ScrollView contentContainerStyle={{ paddingTop: top, paddingBottom: bottom, paddingHorizontal: gap, flexDirection: "row", flexWrap: "wrap", gap }}>
      {ordered.map((p) => (
        <GroupTile
          key={p.user_id}
          person={p}
          isMe={p.user_id === myId}
          participant={p.user_id === myId ? undefined : remoteOf(p.user_id)}
          camera={p.user_id === myId ? localCam : cameraOf(p.user_id)}
          mirror={p.user_id === myId && facing === "user"}
          style={{ width: tileW, height: tileH }}
        />
      ))}
    </ScrollView>
  );
}

function GroupTile({
  person,
  isMe,
  participant,
  camera,
  mirror,
  style,
}: {
  person: CallPerson;
  isMe: boolean;
  participant: Participant | undefined;
  camera: ReturnType<typeof useTracks>[number] | undefined;
  mirror: boolean;
  style: object;
}) {
  const target = isMe ? camera?.participant : participant;
  const videoOn = useSourceOn(target, Track.Source.Camera);
  const micOn = useSourceOn(target, Track.Source.Microphone);
  const speaking = useSpeaking(target);
  const here = isMe || !!participant;
  return (
    <View
      style={[
        styles.tile,
        style,
        { borderColor: speaking ? GREEN : "transparent", opacity: here ? 1 : 0.55 },
      ]}
    >
      {videoOn && camera && isTrackReference(camera) ? (
        <VideoTrack trackRef={camera} style={styles.fill} objectFit="cover" mirror={mirror} zOrder={0} />
      ) : (
        <View style={[styles.fill, styles.center]}>
          <Avatar label={person.name} size={72} uri={person.avatar_url} />
        </View>
      )}
      <View style={styles.tileLabel}>
        {!micOn && here ? <Ionicons name="mic-off" size={13} color="#fff" /> : null}
        <AppText size={12} weight="600" numberOfLines={1} style={{ color: "#fff", flexShrink: 1 }}>
          {isMe ? "You" : person.name}
          {!here ? " · Ringing…" : ""}
        </AppText>
      </View>
    </View>
  );
}

/* --------------------------------------------------------------- buttons -- */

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
  centerCol: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 24 },
  textBtn: { marginTop: 20, paddingHorizontal: 22, paddingVertical: 12, borderRadius: 24, backgroundColor: GLASS },
  answerRow: { flexDirection: "row", justifyContent: "space-around", paddingHorizontal: 40 },
  answerCol: { alignItems: "center" },
  top: { position: "absolute", top: 0, left: 0, right: 0, alignItems: "center", paddingHorizontal: 60 },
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
    paddingTop: 18,
    paddingHorizontal: 12,
  },
  round: { alignItems: "center", justifyContent: "center" },
  pip: {
    position: "absolute",
    right: 14,
    width: 104,
    height: 150,
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: "#111",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.35)",
  },
  speakRing: {
    padding: 8,
    borderRadius: 100,
    borderWidth: 3,
    borderColor: "rgba(255,255,255,0.18)",
  },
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
