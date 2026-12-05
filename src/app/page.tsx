"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ref, set } from "firebase/database";
import { Crown, Play, Users } from "lucide-react";
import { getRealtimeDb } from "@/lib/firebase";
import { fetchHumorShorts, getOrCreateLocalUserId } from "@/lib/youtube";

export default function HomePage() {
  const router = useRouter();
  const [hostName, setHostName] = useState("");
  const [roomName, setRoomName] = useState("Sexta dos Shorts");
  const [joinCode, setJoinCode] = useState("");
  const [joinName, setJoinName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleCreateRoom(e: React.FormEvent) {
    e.preventDefault();
    if (!hostName.trim()) return;
    setLoading(true);
    setError("");
    try {
      const db = getRealtimeDb();
      const code = `RAVE-${Math.floor(100 + Math.random() * 900)}`;
      const uid = getOrCreateLocalUserId();
      sessionStorage.setItem("raveshorts_name", hostName.trim());
      const initialQueue = await fetchHumorShorts([], 12);

      await set(ref(db, `rooms/${code}`), {
        name: roomName.trim() || "Sala RaveShorts",
        hostId: uid,
        currentIndex: 0,
        isPlaying: false,
        playbackOffsetSec: 0,
        playbackStartedAt: 0,
        queue: initialQueue,
        createdAt: Date.now(),
      });

      router.push(`/sala/${code}`);
    } catch (err) {
      setError("Erro ao conectar no Firebase. Verifique o arquivo .env.local.");
      setLoading(false);
    }
  }

  function handleJoinRoom(e: React.FormEvent) {
    e.preventDefault();
    const cleanCode = joinCode.trim().toUpperCase();
    if (!cleanCode) return;
    if (joinName.trim()) {
      sessionStorage.setItem("raveshorts_name", joinName.trim());
    }
    router.push(`/sala/${cleanCode}`);
  }

  return (
    <main className="min-h-screen flex items-center justify-center p-4 bg-zinc-950">
      <div className="w-full max-w-4xl grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Criar Sala (Host) */}
        <section className="bg-zinc-900/70 border border-zinc-800 rounded-3xl p-6 flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-fuchsia-500 to-rose-500 flex items-center justify-center">
              <Crown className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-white">Criar Sala (Host)</h1>
              <p className="text-xs text-zinc-400">Você cria a sala e convida os amigos</p>
            </div>
          </div>

          <form onSubmit={handleCreateRoom} className="flex flex-col gap-3 mt-2">
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1">Seu nome</label>
              <input
                type="text"
                required
                value={hostName}
                onChange={(e) => setHostName(e.target.value)}
                placeholder="Ex: Gabriel"
                className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-fuchsia-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1">Nome da sala</label>
              <input
                type="text"
                required
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-fuchsia-500"
              />
            </div>

            {error && <p className="text-xs text-rose-400">{error}</p>}

            <button
              type="submit"
              disabled={loading}
              className="mt-2 w-full py-2.5 rounded-xl bg-fuchsia-600 hover:bg-fuchsia-500 disabled:opacity-50 text-sm font-semibold text-white flex items-center justify-center gap-2 transition"
            >
              <Play className="w-4 h-4 fill-white" />
              <span>{loading ? "Criando sala..." : "Criar e Entrar"}</span>
            </button>
          </form>
        </section>

        {/* Entrar em Sala */}
        <section className="bg-zinc-900/70 border border-zinc-800 rounded-3xl p-6 flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-indigo-600 flex items-center justify-center">
              <Users className="w-5 h-5 text-white" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white">Entrar em uma Sala</h2>
              <p className="text-xs text-zinc-400">Cole o código enviado pelo Host</p>
            </div>
          </div>

          <form onSubmit={handleJoinRoom} className="flex flex-col gap-3 mt-2">
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1">Seu nome</label>
              <input
                type="text"
                required
                value={joinName}
                onChange={(e) => setJoinName(e.target.value)}
                placeholder="Ex: Mariana"
                className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1">Código da sala</label>
              <input
                type="text"
                required
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
                placeholder="Ex: RAVE-492"
                className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2.5 text-sm text-white uppercase focus:outline-none focus:border-indigo-500"
              />
            </div>

            <button
              type="submit"
              className="mt-2 w-full py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-white transition"
            >
              Entrar na Sala
            </button>
          </form>
        </section>
      </div>
    </main>
  );
}
