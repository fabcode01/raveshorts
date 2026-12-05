"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from "react";
import { circularTimeDiff, computeTargetSec } from "@/lib/youtube";

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  loadVideoById: (options: { videoId: string; startSeconds?: number }) => void;
  cueVideoById: (options: { videoId: string; startSeconds?: number }) => void;
  mute: () => void;
  unMute: () => void;
  isMuted: () => boolean;
  setVolume: (volume: number) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  destroy: () => void;
}

interface YTNamespace {
  Player: new (
    element: HTMLElement,
    options: {
      width?: string | number;
      height?: string | number;
      videoId: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: () => void;
        onStateChange?: (event: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
  PlayerState?: {
    UNSTARTED: number;
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const YT_STATE = {
  UNSTARTED: -1,
  ENDED: 0,
  PLAYING: 1,
  PAUSED: 2,
  BUFFERING: 3,
  CUED: 5,
};

let ytApiPromise: Promise<YTNamespace> | null = null;

function loadYouTubeIframeAPI(): Promise<YTNamespace> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("YouTube IFrame API requires a browser environment"));
  }
  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (!ytApiPromise) {
    ytApiPromise = new Promise<YTNamespace>((resolve) => {
      const checkReady = () => {
        if (window.YT?.Player) {
          resolve(window.YT);
          return true;
        }
        return false;
      };

      if (checkReady()) return;

      const prevReady = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        prevReady?.();
        checkReady();
      };

      const existingScript = document.querySelector<HTMLScriptElement>(
        'script[src="https://www.youtube.com/iframe_api"]'
      );
      if (existingScript) {
        existingScript.addEventListener("load", () => {
          checkReady();
        });
      } else {
        const tag = document.createElement("script");
        tag.src = "https://www.youtube.com/iframe_api";
        tag.async = true;
        document.head.appendChild(tag);
      }
    });
  }
  return ytApiPromise;
}

export interface SyncedYoutubePlayerHandle {
  getCurrentTime: () => number | null;
  manualSync: () => void;
}

interface SyncedYoutubePlayerProps {
  videoId: string;
  isHost: boolean;
  isPlaying: boolean;
  playbackOffsetSec: number;
  playbackStartedAt: number;
  getServerNow: () => number;
  onHostSync: (playing: boolean, currentSec: number) => void;
  onMutedAutoplayChange?: (mutedDueToAutoplay: boolean) => void;
}

export const SyncedYoutubePlayer = forwardRef<SyncedYoutubePlayerHandle, SyncedYoutubePlayerProps>(
  function SyncedYoutubePlayer(
    {
      videoId,
      isHost,
      isPlaying,
      playbackOffsetSec,
      playbackStartedAt,
      getServerNow,
      onHostSync,
      onMutedAutoplayChange,
    },
    ref
  ) {
    const wrapperRef = useRef<HTMLDivElement>(null);
    const playerRef = useRef<YTPlayerInstance | null>(null);
    const readyRef = useRef(false);
    const loadedVideoIdRef = useRef<string>("");
    const suppressHostEventsUntilRef = useRef(0);
    const pauseDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const autoplayCheckRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const latestRef = useRef({
      videoId,
      isHost,
      isPlaying,
      playbackOffsetSec,
      playbackStartedAt,
      getServerNow,
      onHostSync,
      onMutedAutoplayChange,
    });
    latestRef.current = {
      videoId,
      isHost,
      isPlaying,
      playbackOffsetSec,
      playbackStartedAt,
      getServerNow,
      onHostSync,
      onMutedAutoplayChange,
    };

    const getExpectedSec = useCallback((durationSec?: number) => {
      const { isPlaying: playing, playbackOffsetSec: offset, playbackStartedAt: started, getServerNow: nowFn } =
        latestRef.current;
      return computeTargetSec(playing, offset, started, nowFn(), durationSec);
    }, []);

    const scheduleAutoplayFallbackCheck = useCallback(() => {
      if (autoplayCheckRef.current) clearTimeout(autoplayCheckRef.current);
      autoplayCheckRef.current = setTimeout(() => {
        const player = playerRef.current;
        if (!player || !readyRef.current) return;
        const { isHost: host, isPlaying: playing, onMutedAutoplayChange: notifyMuted } = latestRef.current;
        if (host || !playing) return;

        const state = player.getPlayerState();
        if (state !== YT_STATE.PLAYING && state !== YT_STATE.BUFFERING) {
          const duration = player.getDuration();
          const target = getExpectedSec(duration);
          player.mute();
          player.seekTo(target, true);
          player.playVideo();
          notifyMuted?.(true);
        }
      }, 850);
    }, [getExpectedSec]);

    const applyPlaybackState = useCallback(
      (forceSeek = false) => {
        const player = playerRef.current;
        if (!player || !readyRef.current) return;

        const { videoId: nextVid, isHost: host, isPlaying: playing } = latestRef.current;
        if (!nextVid) return;

        const duration = player.getDuration();
        const targetSec = getExpectedSec(duration);
        const state = player.getPlayerState();
        const actualSec = player.getCurrentTime();

        if (loadedVideoIdRef.current !== nextVid) {
          loadedVideoIdRef.current = nextVid;
          suppressHostEventsUntilRef.current = Date.now() + 1000;
          if (playing) {
            player.loadVideoById({ videoId: nextVid, startSeconds: targetSec });
            if (!host) scheduleAutoplayFallbackCheck();
          } else {
            player.cueVideoById({ videoId: nextVid, startSeconds: targetSec });
          }
          return;
        }

        const drift = circularTimeDiff(actualSec, targetSec, duration);

        if (playing) {
          // Avoid micro-stutter on Host when Firebase echoes back the host's own state
          const alreadySynced = host && state === YT_STATE.PLAYING && drift < 1.0 && !forceSeek;
          if (alreadySynced) return;

          suppressHostEventsUntilRef.current = Date.now() + 900;
          if (forceSeek || drift > 0.9 || state !== YT_STATE.PLAYING) {
            player.seekTo(targetSec, true);
          }
          if (state !== YT_STATE.PLAYING && state !== YT_STATE.BUFFERING) {
            player.playVideo();
            if (!host) scheduleAutoplayFallbackCheck();
          }
        } else {
          const alreadyPausedSynced = host && state === YT_STATE.PAUSED && drift < 0.6 && !forceSeek;
          if (alreadyPausedSynced) return;

          const unstartedAtStart =
            (state === YT_STATE.UNSTARTED || state === YT_STATE.CUED) && targetSec <= 0.5;
          if (unstartedAtStart) return;

          suppressHostEventsUntilRef.current = Date.now() + 900;
          if (state === YT_STATE.PLAYING || state === YT_STATE.BUFFERING) {
            player.pauseVideo();
          }
          if (forceSeek || drift > 0.6) {
            player.seekTo(targetSec, true);
          }
        }
      },
      [getExpectedSec, scheduleAutoplayFallbackCheck]
    );

    useImperativeHandle(
      ref,
      () => ({
        getCurrentTime: () => {
          const player = playerRef.current;
          if (!player || !readyRef.current) return null;
          const t = player.getCurrentTime();
          return Number.isFinite(t) ? t : null;
        },
        manualSync: () => {
          const player = playerRef.current;
          if (!player || !readyRef.current) return;
          const duration = player.getDuration();
          const targetSec = getExpectedSec(duration);
          player.unMute();
          player.setVolume(100);
          latestRef.current.onMutedAutoplayChange?.(false);
          suppressHostEventsUntilRef.current = Date.now() + 900;
          player.seekTo(targetSec, true);
          if (latestRef.current.isPlaying) {
            player.playVideo();
          } else {
            player.pauseVideo();
          }
        },
      }),
      [getExpectedSec]
    );

    // Mount YT.Player once per isHost role; video switches use loadVideoById without reloading iframe
    const hasVideo = Boolean(videoId);
    useEffect(() => {
      let cancelled = false;
      const wrapper = wrapperRef.current;
      if (!wrapper || !hasVideo) return;

      readyRef.current = false;

      loadYouTubeIframeAPI().then((YT) => {
        if (cancelled || !wrapperRef.current) return;
        const bootVideoId = latestRef.current.videoId;
        if (!bootVideoId) return;

        loadedVideoIdRef.current = bootVideoId;
        wrapperRef.current.innerHTML = "";
        const mountNode = document.createElement("div");
        mountNode.style.width = "100%";
        mountNode.style.height = "100%";
        wrapperRef.current.appendChild(mountNode);

        playerRef.current = new YT.Player(mountNode, {
          width: "100%",
          height: "100%",
          videoId: bootVideoId,
          playerVars: {
            autoplay: 0,
            controls: isHost ? 1 : 0,
            rel: 0,
            playsinline: 1,
            enablejsapi: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: () => {
              if (cancelled) return;
              readyRef.current = true;
              applyPlaybackState(true);
            },
            onStateChange: (event) => {
              if (cancelled || !playerRef.current) return;
              const player = playerRef.current;
              const {
                isHost: host,
                isPlaying: roomPlaying,
                onHostSync: hostSync,
                onMutedAutoplayChange: notifyMuted,
              } = latestRef.current;

              // Loop seamlessly when video finishes
              if (event.data === YT_STATE.ENDED) {
                if (roomPlaying) {
                  suppressHostEventsUntilRef.current = Date.now() + 800;
                  player.seekTo(0, true);
                  player.playVideo();
                }
                return;
              }

              if (!host && event.data === YT_STATE.PLAYING) {
                notifyMuted?.(player.isMuted());
                return;
              }

              // Host interacting directly with YouTube iframe controls (play/pause/scrub)
              if (host && Date.now() > suppressHostEventsUntilRef.current) {
                if (event.data === YT_STATE.PLAYING) {
                  if (pauseDebounceRef.current) {
                    clearTimeout(pauseDebounceRef.current);
                    pauseDebounceRef.current = null;
                  }
                  const actual = player.getCurrentTime();
                  const duration = player.getDuration();
                  const expected = getExpectedSec(duration);
                  if (!roomPlaying || circularTimeDiff(actual, expected, duration) > 1.0) {
                    hostSync(true, actual);
                  }
                } else if (event.data === YT_STATE.PAUSED) {
                  if (pauseDebounceRef.current) clearTimeout(pauseDebounceRef.current);
                  // Debounce pause because scrubbing inside YouTube briefly emits PAUSED before BUFFERING/PLAYING
                  pauseDebounceRef.current = setTimeout(() => {
                    if (!playerRef.current || !readyRef.current) return;
                    if (Date.now() <= suppressHostEventsUntilRef.current) return;
                    if (
                      playerRef.current.getPlayerState() === YT_STATE.PAUSED &&
                      latestRef.current.isPlaying
                    ) {
                      hostSync(false, playerRef.current.getCurrentTime());
                    }
                  }, 220);
                }
              }
            },
          },
        });
      });

      return () => {
        cancelled = true;
        readyRef.current = false;
        if (pauseDebounceRef.current) clearTimeout(pauseDebounceRef.current);
        if (autoplayCheckRef.current) clearTimeout(autoplayCheckRef.current);
        try {
          playerRef.current?.destroy();
        } catch {}
        playerRef.current = null;
        if (wrapper) wrapper.innerHTML = "";
      };
    }, [isHost, hasVideo, applyPlaybackState, getExpectedSec]);

    // Sync player whenever playback state or active video changes
    useEffect(() => {
      if (!readyRef.current) return;
      applyPlaybackState(false);
    }, [videoId, isPlaying, playbackOffsetSec, playbackStartedAt, applyPlaybackState]);

    // Periodic drift correction (participant) & scrub/stall heartbeat (host)
    useEffect(() => {
      if (!isPlaying) return;
      const interval = setInterval(() => {
        const player = playerRef.current;
        if (!player || !readyRef.current) return;
        const { isHost: host, isPlaying: playing, onHostSync: hostSync } = latestRef.current;
        if (!playing) return;

        const state = player.getPlayerState();
        const duration = player.getDuration();
        const actual = player.getCurrentTime();
        const expected = getExpectedSec(duration);

        if (host) {
          if (state === YT_STATE.PLAYING && Date.now() > suppressHostEventsUntilRef.current) {
            if (circularTimeDiff(actual, expected, duration) > 1.3) {
              hostSync(true, actual);
            }
          }
        } else {
          if (state === YT_STATE.PLAYING) {
            if (circularTimeDiff(actual, expected, duration) > 1.5) {
              player.seekTo(expected, true);
            }
          } else if (state === YT_STATE.PAUSED || state === YT_STATE.CUED) {
            player.seekTo(expected, true);
            player.playVideo();
            scheduleAutoplayFallbackCheck();
          }
        }
      }, 2000);

      return () => clearInterval(interval);
    }, [isPlaying, isHost, getExpectedSec, scheduleAutoplayFallbackCheck]);

    return (
      <div
        ref={wrapperRef}
        className={`absolute inset-0 w-full h-full ${!isHost ? "pointer-events-none" : ""}`}
      />
    );
  }
);
