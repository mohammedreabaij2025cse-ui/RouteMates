"use client";

import { useEffect, useRef } from "react";

export function AmbientBackground() {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof window === "undefined") {
      return;
    }

    const mediaMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const mediaPointer = window.matchMedia("(pointer: fine)");
    if (mediaMotion.matches || !mediaPointer.matches) {
      return;
    }

    let rafId = 0;
    let nextX = 50;
    let nextY = 35;

    function handlePointerMove(event: PointerEvent) {
      nextX = (event.clientX / Math.max(window.innerWidth, 1)) * 100;
      nextY = (event.clientY / Math.max(window.innerHeight, 1)) * 100;
      if (rafId) {
        return;
      }
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        el?.style.setProperty("--torch-x", `${nextX.toFixed(2)}%`);
        el?.style.setProperty("--torch-y", `${nextY.toFixed(2)}%`);
      });
    }

    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, []);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="routemates-ambient-bg"
    >
      {/* Layer 1 & 3: Dark navy atmosphere, subtle map grid & interactive torch */}
      <div className="routemates-map-grid" />
      <div className="routemates-wave-layer routemates-wave-one" />
      <div className="routemates-wave-layer routemates-wave-two" />
      <div className="routemates-cursor-torch" />

      {/* Layer 2: Connected Mobility World — REC Main Gate hub, curved roads & vehicles */}
      <svg
        className="routemates-route-svg"
        viewBox="0 0 1440 900"
        fill="none"
        preserveAspectRatio="xMidYMid slice"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <linearGradient id="rm-road-primary" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#60A5FA" stopOpacity="0.55" />
            <stop offset="55%" stopColor="#2563EB" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#93C5FD" stopOpacity="0.22" />
          </linearGradient>
          <linearGradient id="rm-road-secondary" x1="0%" y1="50%" x2="100%" y2="50%">
            <stop offset="0%" stopColor="#60A5FA" stopOpacity="0.48" />
            <stop offset="60%" stopColor="#2563EB" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#1E3A8A" stopOpacity="0.18" />
          </linearGradient>

          <linearGradient id="rm-car-torch" x1="0%" y1="50%" x2="100%" y2="50%">
            <stop offset="0%" stopColor="#FEF9C3" stopOpacity="0.78" />
            <stop offset="30%" stopColor="#93C5FD" stopOpacity="0.42" />
            <stop offset="100%" stopColor="#2563EB" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="rm-bike-torch" x1="0%" y1="50%" x2="100%" y2="50%">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.85" />
            <stop offset="35%" stopColor="#60A5FA" stopOpacity="0.46" />
            <stop offset="100%" stopColor="#2563EB" stopOpacity="0" />
          </linearGradient>

          <radialGradient id="rm-hub-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#60A5FA" stopOpacity="0.5" />
            <stop offset="50%" stopColor="#2563EB" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#2563EB" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="rm-headlight-halo" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#93C5FD" stopOpacity="0.44" />
            <stop offset="100%" stopColor="#2563EB" stopOpacity="0" />
          </radialGradient>

          {/* Decorative curved routes extending from REC Main Gate origin hub (310, 610) */}
          <path
            id="rm-corridor-north"
            d="M 310 610 C 420 460, 560 400, 740 310 S 1070 190, 1340 140"
          />
          <path
            id="rm-corridor-east"
            d="M 310 610 C 510 570, 680 510, 910 470 S 1190 420, 1390 380"
          />
          <path
            id="rm-corridor-south"
            d="M 310 610 C 470 690, 690 730, 920 690 S 1190 660, 1360 720"
          />
          <path
            id="rm-corridor-west"
            d="M 310 610 C 240 460, 210 310, 320 180 S 560 95, 760 110"
          />
        </defs>

        {/* Subtle city-map collector arcs */}
        <path
          d="M 80 840 C 320 740, 620 790, 960 640 S 1320 480, 1500 500"
          stroke="#60A5FA"
          strokeOpacity="0.1"
          strokeWidth="1.25"
        />
        <path
          d="M 140 80 C 380 180, 540 270, 820 260 S 1180 290, 1460 220"
          stroke="#60A5FA"
          strokeOpacity="0.1"
          strokeWidth="1.25"
        />

        {/* Illuminated transit routes from REC Main Gate */}
        <use href="#rm-corridor-north" stroke="url(#rm-road-primary)" strokeWidth="2.4" />
        <use
          href="#rm-corridor-north"
          className="routemates-route-flow"
          stroke="#93C5FD"
          strokeOpacity="0.44"
          strokeWidth="2"
          strokeDasharray="10 16"
        />

        <use href="#rm-corridor-east" stroke="url(#rm-road-secondary)" strokeWidth="2.1" />
        <use
          href="#rm-corridor-east"
          className="routemates-route-flow"
          stroke="#60A5FA"
          strokeOpacity="0.34"
          strokeWidth="1.75"
          strokeDasharray="8 16"
        />

        <use href="#rm-corridor-south" stroke="url(#rm-road-secondary)" strokeWidth="1.85" />
        <use
          href="#rm-corridor-south"
          className="routemates-route-flow-reverse"
          stroke="#60A5FA"
          strokeOpacity="0.28"
          strokeWidth="1.5"
          strokeDasharray="7 15"
        />

        <use href="#rm-corridor-west" stroke="url(#rm-road-primary)" strokeWidth="1.75" />

        {/* REC Main Gate Origin Hub */}
        <g>
          <circle cx="310" cy="610" r="64" fill="url(#rm-hub-glow)" />
          <circle
            cx="310"
            cy="610"
            r="38"
            className="routemates-beacon-pulse"
            stroke="#60A5FA"
            strokeOpacity="0.45"
            strokeWidth="1.5"
          />
          <circle
            cx="310"
            cy="610"
            r="20"
            fill="#0B1936"
            fillOpacity="0.85"
            stroke="#60A5FA"
            strokeOpacity="0.7"
            strokeWidth="1.75"
          />
          <circle cx="310" cy="610" r="7" fill="#60A5FA" />
          <circle cx="310" cy="610" r="3" fill="#FFFFFF" />
          <text
            x="310"
            y="664"
            textAnchor="middle"
            fill="#93C5FD"
            fillOpacity="0.75"
            fontSize="10"
            fontWeight="700"
            letterSpacing="2"
          >
            REC MAIN GATE
          </text>
        </g>

        {/* Intermediate & Destination Waypoint Nodes */}
        <g>
          {/* Intermediate waypoints */}
          <circle cx="740" cy="310" r="13" fill="#2563EB" fillOpacity="0.24" />
          <circle cx="740" cy="310" r="4.5" fill="#EFF6FF" stroke="#3B82F6" strokeWidth="2" />

          <circle cx="910" cy="470" r="13" fill="#2563EB" fillOpacity="0.22" />
          <circle cx="910" cy="470" r="4.5" fill="#DBEAFE" stroke="#2563EB" strokeWidth="2" />

          <circle cx="920" cy="690" r="12" fill="#2563EB" fillOpacity="0.2" />
          <circle cx="920" cy="690" r="4" fill="#93C5FD" />

          {/* Destination beacons */}
          <circle
            cx="1340"
            cy="140"
            r="22"
            className="routemates-beacon-pulse"
            stroke="#60A5FA"
            strokeOpacity="0.55"
            strokeWidth="1.5"
          />
          <circle cx="1340" cy="140" r="12" fill="#2563EB" fillOpacity="0.28" />
          <circle cx="1340" cy="140" r="4.5" fill="#FFFFFF" stroke="#3B82F6" strokeWidth="2" />

          <circle
            cx="1390"
            cy="380"
            r="19"
            className="routemates-beacon-pulse"
            stroke="#60A5FA"
            strokeOpacity="0.45"
            strokeWidth="1.5"
          />
          <circle cx="1390" cy="380" r="10" fill="#2563EB" fillOpacity="0.24" />
          <circle cx="1390" cy="380" r="4" fill="#DBEAFE" />

          <circle cx="1360" cy="720" r="14" fill="#2563EB" fillOpacity="0.2" />
          <circle cx="1360" cy="720" r="4" fill="#93C5FD" />

          <circle cx="760" cy="110" r="14" fill="#2563EB" fillOpacity="0.2" />
          <circle cx="760" cy="110" r="4" fill="#93C5FD" />
        </g>

        {/* Animated Cab on North Corridor */}
        <g className="routemates-moving-vehicle">
          <circle cx="14" cy="0" r="32" fill="url(#rm-headlight-halo)" />
          <path d="M13 -6 L118 -32 L118 32 L13 6 Z" fill="url(#rm-car-torch)" />
          <rect
            x="-15"
            y="-8.5"
            width="30"
            height="17"
            rx="6"
            fill="#0A162E"
            stroke="#60A5FA"
            strokeOpacity="0.85"
            strokeWidth="1.4"
          />
          <rect x="-6.5" y="-5.5" width="12.5" height="11" rx="3" fill="#2563EB" />
          <circle cx="13.5" cy="-4.8" r="1.5" fill="#FEF9C3" />
          <circle cx="13.5" cy="4.8" r="1.5" fill="#FEF9C3" />
          <rect x="-15" y="-5.5" width="1.8" height="3" rx="0.8" fill="#EF4444" />
          <rect x="-15" y="2.5" width="1.8" height="3" rx="0.8" fill="#EF4444" />
          <animateMotion dur="19s" repeatCount="indefinite" rotate="auto">
            <mpath href="#rm-corridor-north" />
          </animateMotion>
        </g>

        {/* Animated Auto-rickshaw on East Corridor */}
        <g className="routemates-moving-vehicle">
          <circle cx="12" cy="0" r="26" fill="url(#rm-headlight-halo)" />
          <path d="M11 -4.5 L98 -24 L98 24 L11 4.5 Z" fill="url(#rm-car-torch)" />
          <path
            d="M-13 -7 L4 -7 L12 -3.5 L12 3.5 L4 7 L-13 7 Z"
            fill="#12274B"
            stroke="#93C5FD"
            strokeOpacity="0.8"
            strokeWidth="1.3"
          />
          <rect x="-9" y="-4.5" width="9" height="9" rx="2.5" fill="#3B82F6" />
          <circle cx="11" cy="0" r="1.7" fill="#FEF9C3" />
          <rect x="-13" y="-4.5" width="1.8" height="2.5" rx="0.8" fill="#EF4444" />
          <rect x="-13" y="2" width="1.8" height="2.5" rx="0.8" fill="#EF4444" />
          <animateMotion
            dur="23s"
            begin="-7s"
            repeatCount="indefinite"
            rotate="auto"
          >
            <mpath href="#rm-corridor-east" />
          </animateMotion>
        </g>

        {/* Animated Bike on South Corridor */}
        <g className="routemates-moving-vehicle">
          <circle cx="9" cy="0" r="22" fill="url(#rm-headlight-halo)" />
          <path d="M9 -2.5 L88 -19 L88 19 L9 2.5 Z" fill="url(#rm-bike-torch)" />
          <rect
            x="-10"
            y="-3.5"
            width="20"
            height="7"
            rx="3.5"
            fill="#2563EB"
            stroke="#DBEAFE"
            strokeWidth="1.2"
          />
          <circle cx="1.5" cy="0" r="2.4" fill="#071329" />
          <circle cx="9" cy="0" r="1.6" fill="#FFFFFF" />
          <rect x="-10" y="-1.5" width="2" height="3" rx="1" fill="#F87171" />
          <animateMotion
            dur="15s"
            begin="-4s"
            repeatCount="indefinite"
            rotate="auto"
          >
            <mpath href="#rm-corridor-south" />
          </animateMotion>
        </g>
      </svg>
    </div>
  );
}
