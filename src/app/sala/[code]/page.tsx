"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { onDisconnect, onValue, push, ref, remove, runTransaction, set, update } from "firebase/database";
import { ArrowDown, Crown, FastForward, Link as LinkIcon, LogOut, Play, Pause, Send, Users, Volume2 } from "lucide-react";
import { SyncedYoutubePlayer, SyncedYoutubePlayerHandle } from "@/components/SyncedYoutubePlayer";
import { getRealtimeDb } from "@/lib/firebase";
import { ShortItem, computeTargetSec, extractYoutubeId, fetchHumorShorts, getOrCreateLocalUserId } from "@/lib/youtube";

interface Participant {
  name: string;
  joinedAt: number;
}

interface ChatMsg {
  sender: string;
  text: string;
  ts: number;
}

// Evita que o unmount simulado do React Strict Mode apague a sala ao montar
const pendingHostCloseTimers = new Map<string, ReturnType<typeof setTimeout>>();

export default function SalaPage() {
  const params = useParams<{ code: string }>();
  const router = useRouter();
  const roomCode = (params?.code || "").toUpperCase();

  const [userId, setUserId] = useState("");
  const [userName, setUserName] = useState("");
  const [needsName, setNeedsName] = useState(true);
  const [nameInput, setNameInput] = useState("");
  const [roomName, setRoomName] = useState("Carregando...");
  const [roomLoaded, setRoomLoaded] = useState(false);
  const [roomClosed, setRoomClosed] = useState(false);
  const [hostId, setHostId] = useState("");
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackOffsetSec, setPlaybackOffsetSec] = useState(0);
  const [playbackStartedAt, setPlaybackStartedAt] = useState(0);
  const [mutedDueToAutoplay, setMutedDueToAutoplay] = useState(false);
  const [queue, setQueue] = useState<ShortItem[]>([]);
  const [participants, setParticipants] = useState<Record<string, Participant>>({});
  const [skipVotes, setSkipVotes] = useState<Record<string, boolean>>({});
  const [chat, setChat] = useState<ChatMsg[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [shortUrl, setShortUrl] = useState("");
  const [copied, setCopied] = useState(false);

  const playerRef = useRef<SyncedYoutubePlayerHandle>(null);
  const serverOffsetRef = useRef(0);
  const lastAutoAdvanceIndexRef = useRef<number | null>(null);
  const roomClosedRef = useRef(false);
  const fetchingMoreRef = useRef(false);
  const lastFetchAtRef = useRef(0);

  const getServerNow = useCallback(() => Date.now() + serverOffsetRef.current, []);

  // Conecta na sala e lê estado em tempo real (sem registrar participante antes de informar o nome)
  useEffect(() => {
    const uid = getOrCreateLocalUserId();
    const storedName = sessionStorage.getItem("raveshorts_name")?.trim() || "";
    setUserId(uid);
    if (storedName) {
      setUserName(storedName);
      setNeedsName(false);
    } else {
      setUserName("");
      setNeedsName(true);
    }
    roomClosedRef.current = false;

    const db = getRealtimeDb();
    const offsetRef = ref(db, ".info/serverTimeOffset");
    const unsubOffset = onValue(offsetRef, (snap) => {
      serverOffsetRef.current = Number(snap.val() || 0);
    });

    const roomRef = ref(db, `rooms/${roomCode}`);
    const unsubRoom = onValue(roomRef, (snap) => {
      const data = snap.val();
      if (!data || !data.hostId) {
        roomClosedRef.current = true;
        setRoomClosed(true);
        setRoomLoaded(true);
        return;
      }

      roomClosedRef.current = false;
      setRoomClosed(false);
      setRoomLoaded(true);
      setRoomName(data.name || roomCode);
      setHostId(data.hostId || "");
      setCurrentIndex(data.currentIndex || 0);
      setIsPlaying(Boolean(data.isPlaying));
      setPlaybackOffsetSec(Number(data.playbackOffsetSec || 0));
      setPlaybackStartedAt(Number(data.playbackStartedAt || 0));
      setQueue(Array.isArray(data.queue) ? data.queue : Object.values(data.queue || {}));
      setParticipants(data.participants || {});
      setSkipVotes(data.skipVotes || {});
      setChat(data.chat ? Object.values(data.chat) : []);
    });

    return () => {
      unsubOffset();
      unsubRoom();
    };
  }, [roomCode]);

  // Só registra presença na sala após o participante informar seu nome
  useEffect(() => {
    if (!userId || !userName || needsName || !roomLoaded || roomClosed) return;

    const db = getRealtimeDb();
    const userRef = ref(db, `rooms/${roomCode}/participants/${userId}`);
    const voteRef = ref(db, `rooms/${roomCode}/skipVotes/${userId}`);

    set(userRef, { name: userName, joinedAt: Date.now() });
    const userDisconnect = onDisconnect(userRef);
    userDisconnect.remove();
    const voteDisconnect = onDisconnect(voteRef);
    voteDisconnect.remove();

    return () => {
      userDisconnect.cancel();
      voteDisconnect.cancel();
      if (!roomClosedRef.current) {
        remove(userRef);
        remove(voteRef);
      }
    };
  }, [roomCode, userId, userName, needsName, roomLoaded, roomClosed]);

  const participantEntries = Object.entries(participants);
  const totalUsers = participantEntries.length;
  const votedCount = participantEntries.filter(([uid]) => Boolean(skipVotes[uid])).length;
  const isHost = userId !== "" && userId === hostId;
  const hasVoted = Boolean(skipVotes[userId]);
  const currentShort = queue[currentIndex];
  const currentVideoId = currentShort?.id || "";

  // Fecha a sala automaticamente quando o Host sai (fecha aba, desconecta ou navega para fora)
  useEffect(() => {
    if (!isHost || !roomCode || roomClosed) return;

    const pendingTimer = pendingHostCloseTimers.get(roomCode);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      pendingHostCloseTimers.delete(roomCode);
    }

    const db = getRealtimeDb();
    const roomRef = ref(db, `rooms/${roomCode}`);
    const roomDisconnect = onDisconnect(roomRef);
    roomDisconnect.remove();

    const handlePageHide = () => {
      roomClosedRef.current = true;
      remove(roomRef);
    };

    window.addEventListener("pagehide", handlePageHide);

    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      roomDisconnect.cancel();

      if (!roomClosedRef.current) {
        const timer = setTimeout(() => {
          pendingHostCloseTimers.delete(roomCode);
          remove(roomRef);
        }, 250);
        pendingHostCloseTimers.set(roomCode, timer);
      }
    };
  }, [isHost, roomCode, roomClosed]);

  const appendShortsToQueue = useCallback(
    async (newItems: ShortItem[]) => {
      if (newItems.length === 0 || roomClosedRef.current) {
        return { addedCount: 0, totalCount: queue.length };
      }
      const db = getRealtimeDb();
      let addedCount = 0;
      let totalCount = queue.length;
      await runTransaction(ref(db, `rooms/${roomCode}/queue`), (currentQueue) => {
        const existing: ShortItem[] = Array.isArray(currentQueue)
          ? currentQueue
          : Object.values(currentQueue || {});
        const existingIds = new Set(existing.map((item) => item.id));
        const uniqueNew = newItems.filter((item) => !existingIds.has(item.id));
        addedCount = uniqueNew.length;
        const next = uniqueNew.length === 0 ? existing : [...existing, ...uniqueNew];
        totalCount = next.length;
        return next;
      });
      return { addedCount, totalCount };
    },
    [roomCode, queue.length]
  );

  const advanceToNextShort = useCallback(async () => {
    if (!isHost || roomClosedRef.current) return;
    const db = getRealtimeDb();
    let nextIdx = currentIndex + 1;

    if (nextIdx >= queue.length) {
      const existingIds = queue.map((item) => item.id);
      const more = await fetchHumorShorts(existingIds, 12);
      const { totalCount } = await appendShortsToQueue(more);
      if (nextIdx >= totalCount && totalCount > 0) {
        nextIdx = 0;
      }
    }

    await update(ref(db, `rooms/${roomCode}`), {
      currentIndex: nextIdx,
      skipVotes: null,
      isPlaying: true,
      playbackOffsetSec: 0,
      playbackStartedAt: getServerNow(),
    });
  }, [isHost, currentIndex, queue, roomCode, getServerNow, appendShortsToQueue]);

  // Pré-carrega novos Shorts de humor automaticamente para manter a fila infinita
  useEffect(() => {
    if (!isHost || roomClosed || queue.length === 0) return;
    const remaining = queue.length - 1 - currentIndex;
    if (remaining > 4 || fetchingMoreRef.current) return;
    if (Date.now() - lastFetchAtRef.current < 4000) return;

    fetchingMoreRef.current = true;
    lastFetchAtRef.current = Date.now();
    const excludeIds = queue.map((item) => item.id);

    fetchHumorShorts(excludeIds, 12)
      .then((items) => appendShortsToQueue(items))
      .finally(() => {
        fetchingMoreRef.current = false;
      });
  }, [isHost, roomClosed, currentIndex, queue, appendShortsToQueue]);

  // Libera trava de auto-advance quando o índice da fila avança
  useEffect(() => {
    if (lastAutoAdvanceIndexRef.current !== currentIndex) {
      lastAutoAdvanceIndexRef.current = null;
    }
  }, [currentIndex]);

  // Auto-advance quando votação unânime é atingida (Host executa)
  useEffect(() => {
    if (!isHost || roomClosed || totalUsers === 0 || queue.length === 0) return;
    if (votedCount >= totalUsers && lastAutoAdvanceIndexRef.current !== currentIndex) {
      lastAutoAdvanceIndexRef.current = currentIndex;
      void advanceToNextShort();
    }
  }, [isHost, roomClosed, votedCount, totalUsers, currentIndex, queue.length, advanceToNextShort]);

  const handleHostSync = useCallback(
    (playing: boolean, currentSec: number) => {
      if (!isHost || roomClosedRef.current) return;
      const db = getRealtimeDb();
      const safeSec = Math.max(0, currentSec);
      if (playing) {
        update(ref(db, `rooms/${roomCode}`), {
          isPlaying: true,
          playbackOffsetSec: safeSec,
          playbackStartedAt: getServerNow(),
        });
      } else {
        update(ref(db, `rooms/${roomCode}`), {
          isPlaying: false,
          playbackOffsetSec: safeSec,
          playbackStartedAt: 0,
        });
      }
    },
    [isHost, roomCode, getServerNow]
  );

  async function handleCloseRoom() {
    if (!isHost) return;
    roomClosedRef.current = true;
    const db = getRealtimeDb();
    await remove(ref(db, `rooms/${roomCode}`));
    router.push("/");
  }

  async function toggleVote() {
    if (!userId || roomClosed) return;
    const db = getRealtimeDb();
    const voteRef = ref(db, `rooms/${roomCode}/skipVotes/${userId}`);
    if (!hasVoted) {
      await set(voteRef, true);
    } else {
      await remove(voteRef);
    }
  }

  async function handleForceSkip() {
    if (!isHost || roomClosed || queue.length === 0) return;
    await advanceToNextShort();
  }

  async function handleTogglePlay() {
    if (!isHost || roomClosed) return;
    const db = getRealtimeDb();
    const nextState = !isPlaying;
    const livePlayerSec = playerRef.current?.getCurrentTime();
    const fallbackSec = computeTargetSec(isPlaying, playbackOffsetSec, playbackStartedAt, getServerNow());
    const currentSec = livePlayerSec !== null && livePlayerSec !== undefined ? livePlayerSec : fallbackSec;

    if (nextState) {
      await update(ref(db, `rooms/${roomCode}`), {
        isPlaying: true,
        playbackOffsetSec: Math.max(0, currentSec),
        playbackStartedAt: getServerNow(),
      });
    } else {
      await update(ref(db, `rooms/${roomCode}`), {
        isPlaying: false,
        playbackOffsetSec: Math.max(0, currentSec),
        playbackStartedAt: 0,
      });
    }
  }

  function handleParticipantSync() {
    playerRef.current?.manualSync();
  }

  async function handleAddShort(e: React.FormEvent) {
    e.preventDefault();
    if (roomClosed) return;
    const id = extractYoutubeId(shortUrl);
    if (!id) return;
    const db = getRealtimeDb();
    const newItem: ShortItem = { id, title: `Short (${id})`, channel: userName };
    await runTransaction(ref(db, `rooms/${roomCode}/queue`), (currentQueue) => {
      const existing: ShortItem[] = Array.isArray(currentQueue)
        ? currentQueue
        : Object.values(currentQueue || {});
      const insertAt = Math.min(existing.length, currentIndex + 1);
      return [...existing.slice(0, insertAt), newItem, ...existing.slice(insertAt)];
    });
    setShortUrl("");
  }

  async function handleSendChat(e: React.FormEvent) {
    e.preventDefault();
    if (roomClosed || !chatInput.trim()) return;
    const db = getRealtimeDb();
    await push(ref(db, `rooms/${roomCode}/chat`), {
      sender: userName,
      text: chatInput.trim(),
      ts: Date.now(),
    });
    setChatInput("");
  }

  function handleSubmitName(e: React.FormEvent) {
    e.preventDefault();
    const clean = nameInput.trim();
    if (!clean) return;
    sessionStorage.setItem("raveshorts_name", clean);
    setUserName(clean);
    setNeedsName(false);
  }

  function handleCopyLink() {
    navigator.clipboard?.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  if (roomClosed) {
    return (
      <div className="min-h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-zinc-900/80 border border-zinc-800 rounded-3xl p-6 text-center flex flex-col gap-4">
          <h1 className="text-lg font-bold text-white">Sala encerrada</h1>
          <p className="text-sm text-zinc-400">
            O host saiu ou esta sala ({roomCode}) não existe mais.
          </p>
          <button
            onClick={() => router.push("/")}
            className="w-full py-2.5 rounded-xl bg-fuchsia-600 hover:bg-fuchsia-500 text-sm font-semibold text-white transition"
          >
            Voltar para o início
          </button>
        </div>
      </div>
    );
  }

  if (!roomLoaded) {
    return (
      <div className="min-h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center p-4">
        <p className="text-sm text-zinc-400">Carregando sala {roomCode}...</p>
      </div>
    );
  }

  if (needsName) {
    return (
      <div className="min-h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-zinc-900/80 border border-zinc-800 rounded-3xl p-6 flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-indigo-600 flex items-center justify-center">
              <Users className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-white">{roomName}</h1>
              <p className="text-xs text-zinc-400">Sala {roomCode} • Informe seu nome para entrar</p>
            </div>
          </div>

          <form onSubmit={handleSubmitName} className="flex flex-col gap-3">
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1">Seu nome</label>
              <input
                type="text"
                required
                autoFocus
                maxLength={30}
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="Ex: Mariana"
                className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-fuchsia-500"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-fuchsia-600 hover:bg-fuchsia-500 text-sm font-semibold text-white transition"
            >
              Entrar na Sala
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col">
      <header className="border-b border-zinc-800 px-4 h-14 flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-bold text-white">{roomName}</span>
            <span className="text-xs px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300">{roomCode}</span>
          </div>
          <p className="text-[11px] text-zinc-400">
            Você: {userName} {isHost ? "(Host)" : "(Participante)"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleCopyLink}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-zinc-900 hover:bg-zinc-800 border border-zinc-800"
          >
            <LinkIcon className="w-3.5 h-3.5 text-fuchsia-400" />
            <span>{copied ? "Link copiado!" : "Convidar"}</span>
          </button>
          {isHost && (
            <button
              onClick={handleCloseRoom}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Encerrar sala</span>
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto p-4 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Player 9:16 */}
        <section className="lg:col-span-7 flex flex-col items-center">
          <div className="relative w-full max-w-[360px] aspect-[9/16] max-h-[70vh] rounded-3xl overflow-hidden bg-zinc-900 border border-zinc-800">
            {userId !== "" && roomLoaded && currentVideoId && (
              <SyncedYoutubePlayer
                ref={playerRef}
                videoId={currentVideoId}
                isHost={isHost}
                isPlaying={isPlaying}
                playbackOffsetSec={playbackOffsetSec}
                playbackStartedAt={playbackStartedAt}
                getServerNow={getServerNow}
                onHostSync={handleHostSync}
                onMutedAutoplayChange={setMutedDueToAutoplay}
              />
            )}
            <div className="absolute top-3 left-3 px-3 py-1.5 rounded-full bg-black/75 border border-white/15 text-xs font-bold text-white pointer-events-none">
              Pular: <span className="text-fuchsia-400">({votedCount}/{totalUsers || 1})</span>
            </div>
          </div>

          {currentShort && (
            <div className="w-full max-w-[360px] mt-2.5 px-1">
              <p className="text-xs font-semibold text-white truncate">{currentShort.title}</p>
              <p className="text-[11px] text-zinc-400 truncate">
                #{currentIndex + 1} • {currentShort.channel}
              </p>
            </div>
          )}

          <div className="w-full max-w-[360px] mt-3 flex items-center gap-2">
            {isHost ? (
              <button
                onClick={handleTogglePlay}
                className="px-3 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-semibold flex items-center gap-1.5"
              >
                {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>{isPlaying ? "Pausar" : "Play"}</span>
              </button>
            ) : (
              <button
                onClick={handleParticipantSync}
                title="Sincronizar tempo e som"
                className={`px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 ${
                  mutedDueToAutoplay
                    ? "bg-emerald-600/20 hover:bg-emerald-600/30 border-emerald-500/50 text-emerald-300 animate-pulse"
                    : "bg-zinc-900 hover:bg-zinc-800 border-zinc-800"
                }`}
              >
                <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
                <span>{mutedDueToAutoplay ? "Ativar som" : "Sincronizar"}</span>
              </button>
            )}

            <button
              onClick={toggleVote}
              className={`flex-1 py-2 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-2 ${
                hasVoted ? "bg-emerald-600 text-white" : "bg-fuchsia-600 hover:bg-fuchsia-500 text-white"
              }`}
            >
              <ArrowDown className="w-4 h-4" />
              <span>{hasVoted ? `Votado (${votedCount}/${totalUsers})` : `Votar p/ pular (${votedCount}/${totalUsers})`}</span>
            </button>
          </div>
        </section>

        {/* Painel Direito */}
        <aside className="lg:col-span-5 flex flex-col gap-4">
          <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold">Na Sala ({totalUsers})</h2>
              {isHost && (
                <button
                  onClick={handleForceSkip}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30"
                >
                  <FastForward className="w-3 h-3" />
                  <span>Host: Forçar pulo</span>
                </button>
              )}
            </div>
            <div className="flex flex-col gap-2">
              {participantEntries.map(([uid, p]) => (
                <div key={uid} className="flex items-center justify-between text-xs bg-zinc-950/70 px-3 py-2 rounded-xl border border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-white">{p.name}</span>
                    {uid === hostId && <Crown className="w-3.5 h-3.5 text-amber-400" />}
                  </div>
                  <span className={skipVotes[uid] ? "text-emerald-400 font-semibold" : "text-zinc-500"}>
                    {skipVotes[uid] ? "Votou ✓" : "Assistindo"}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <form onSubmit={handleAddShort} className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-4 flex gap-2">
            <input
              type="text"
              value={shortUrl}
              onChange={(e) => setShortUrl(e.target.value)}
              placeholder="Colar link do YouTube Shorts..."
              className="flex-1 bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-fuchsia-500"
            />
            <button type="submit" className="px-3 py-2 rounded-xl bg-fuchsia-600 text-xs font-semibold text-white">
              + Fila
            </button>
          </form>

          <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-4 flex flex-col gap-2 h-64">
            <h3 className="text-xs font-bold text-zinc-300">Chat da Sala</h3>
            <div className="flex-1 overflow-y-auto flex flex-col gap-1.5">
              {chat.map((m, i) => (
                <div key={i} className="text-xs bg-zinc-950/70 px-2.5 py-1.5 rounded-lg">
                  <span className="font-bold text-fuchsia-400">{m.sender}: </span>
                  <span className="text-zinc-200">{m.text}</span>
                </div>
              ))}
            </div>
            <form onSubmit={handleSendChat} className="flex gap-2 pt-1">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Mensagem..."
                className="flex-1 bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-fuchsia-500"
              />
              <button type="submit" className="p-2 rounded-xl bg-fuchsia-600 text-white">
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>
        </aside>
      </main>
    </div>
  );
}
