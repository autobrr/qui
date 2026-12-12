/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { memo } from "react"

function flecks(count: number, width: number, height: number, length: number) {
  return Array.from({ length: count }, (_, i) => {
    const x = (i * 73 + i * i * 19) % width
    const y = (i * 31 + i * i * 7) % height
    return `M${x} ${y}h${1 + i % length}v1H${x}z`
  }).join("")
}

const stars = flecks(90, 400, 98, 2)
const ripples = flecks(76, 400, 32, 13)
const gravel = flecks(145, 400, 15, 5)

const Sky = memo(function Sky() {
  return (
    <svg viewBox="0 0 400 180" className="absolute inset-0 w-full">
      <defs>
        <pattern id="run-dither" patternUnits="userSpaceOnUse" width="4" height="4">
          <path fill="var(--chart-3)" d="M0 0h1v1H0zM2 2h1v1H2z" />
        </pattern>
        <pattern id="run-bands" patternUnits="userSpaceOnUse" width="4" height="3">
          <path fill="var(--chart-2)" d="M0 0h4v1H0z" />
        </pattern>
        <linearGradient id="run-sky" x2="0" y2="1">
          <stop offset=".2" stopColor="var(--background)" />
          <stop offset=".72" stopColor="var(--horizon)" />
        </linearGradient>
        <radialGradient id="run-halo">
          <stop stopColor="var(--foreground)" stopOpacity=".24" />
          <stop offset="1" stopColor="var(--foreground)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="run-lake" x2="0" y2="1">
          <stop stopColor="var(--horizon)" />
          <stop offset="1" stopColor="var(--background)" />
        </linearGradient>
        <path id="run-star" d="M0 -3h1v3h2v1H1v3H0V1h-2V0h2z" />
        <path id="run-pine" d="M-1 0v-6h-10l5-6h-3l5-6h-3l5-7h-3l5-11 5 11H2l5 7H4l5 6H6l5 6H1v6z" />
        <g id="run-ridge">
          <path fill="url(#run-dither)" stroke="var(--chart-4)" strokeWidth=".6" d="M0 94l22-8 9 2 24-19 9 5 8-2 33 23 25-8 10-9 5 1 11-9 10 5 17-17 5 4 8-7 32 29 14 2 19-9 20 12 19-7 21 9 31-23 6 4 14-13 28 35v24H0z" />
          <path fill="var(--secondary)" d="M0 94l22-8-4 9 37-26-6 14 6-1-8 13 25-15 33 15 25-8 26-17-5 13 15-8 17-17-9 15 22-18-8 18 5-2-7 15 15-8 27 6 14 2 19-9-5 11 25 1 19-7-6 9 27 0 31-23-8 13 28-22-6 18 4-2-10 15 40 4v24H0z" />
          <path fill="var(--chart-4)" d="M35 85l20-16 9 5 8-2 9 7-10-4-4 5-9-6-5 6 1-6zM164 77l19-19 5 4 8-7 20 18-14-7-5-6-9 13 4-11-9 6v-5zM341 77l11-9 6 4 14-13 14 18-14-11-7 8 3-6-9 9-7-5z" />
          <path fill="var(--card)" d="M0 103l24-14 40 11 33-4 17 9 21-4 23-10 27 5 26-11 28 12 26-3 23 11 26-4 22-10 31 5 33 7v15H0z" />
          {Array.from({ length: 64 }, (_, i) => (
            <use key={i} href="#run-pine" fill="var(--card)" transform={`translate(${i * 6.25} 116) scale(${0.25 + (i * 7 % 13) / 35})`} />
          ))}
        </g>
        <g id="run-woods" fill="var(--background)">
          <path d="M0 127l20-5 33 10 24-1 42 13 31-5 11 4 44-1 39-12 33-4 38 14 39-1 46-12v35H0z" />
          {[1.8, 1, 1.3, .8, 1.1, .6, .7, .4, .45, .2, .5, .6, .4, .2, .4, .6, 1, .7, 1.25, 1.9, 1.1, 1.5, .9, .8, .45, .6, .4, 1, 1.45, .8, 1.1].map((scale, i) => (
            <g key={i} transform={`translate(${i * 13} ${i < 5 || i > 27 ? 137 : 145}) scale(${scale})`} stroke="var(--chart-5)" strokeWidth=".6" strokeLinejoin="round">
              <use href="#run-pine" />
              <path fill="none" d="M0-36V0M-5-25l5 5 5-5M-7-18l7 6 7-6M-9-12l9 6 9-6" />
            </g>
          ))}
        </g>
        <g id="run-track">
          <path fill="var(--background)" d="M0 152h400v28H0z" />
          <path fill="var(--accent)" d="M0 160h400v5H0z" />
          <path fill="var(--chart-4)" d="M0 160h400v2H0z" />
          <path fill="var(--foreground)" d="M0 160h400v1H0z" />
          <path fill="var(--border)" transform="translate(0 165)" d={gravel} />
          {Array.from({ length: 20 }, (_, i) => (
            <path key={i} fill="var(--chart-4)" transform={`translate(${i * 20} 160)`} d="M0 2h13v1H9v2H3V3H0zM1 0l-2-3 4 2v-3l2 3 3-1-2 2zM13 0v-2l1 1 2-2-1 3z" />
          ))}
        </g>
      </defs>
      <rect width="400" height="180" fill="url(#run-sky)" />
      <path fill="var(--foreground)" opacity=".65" d={stars} />
      <g fill="var(--foreground)">
        <use href="#run-star" x="32" y="41" />
        <use href="#run-star" x="123" y="14" />
        <use href="#run-star" x="269" y="38" />
        <use href="#run-star" x="363" y="14" />
        <use href="#run-star" x="93" y="79" />
      </g>
      <circle cx="316" cy="42" r="62" fill="url(#run-halo)" />
      <circle cx="316" cy="42" r="27" fill="url(#run-bands)" stroke="var(--chart-2)" strokeWidth=".8" />
      <path fill="var(--chart-3)" d="M254 53h38v-2h10v2h12v1h-60zM316 60h26v-2h16v2h19v1h-61zM14 66h27v-2h12v2h22v1H14z" />
    </svg>
  )
})

const Lake = memo(function Lake() {
  return (
    <svg viewBox="0 0 400 180" className="absolute inset-0 w-full">
      <path fill="url(#run-lake)" d="M0 114h400v40H0z" />
      <path fill="var(--chart-3)" opacity=".7" d="M295 114h39v2h-39zM290 118h31v1h-31zM313 121h24v1h-24zM295 124h25v2h-25zM305 129h31v1h-31zM289 133h25v1h-25zM304 137h36v1h-36z" />
      <path fill="var(--chart-4)" opacity=".65" transform="translate(0 115)" d={ripples} />
    </svg>
  )
})

function Strip({ name, offset, top, height }: { name: string; offset: number; top: number; height: number }) {
  return (
    <svg
      data-rabbit="strip"
      viewBox={`0 ${top} 800 ${height}`}
      className="absolute left-0 w-[200%]"
      style={{ top: `${top / 180 * 100}%`, transform: `translateX(${-(offset % 100) / 2}%)` }}
    >
      <use href={name} />
      <use href={name} x="400" />
    </svg>
  )
}

export function RabbitLandscape({ distance }: { distance: number }) {
  return (
    <span aria-hidden="true" data-rabbit="sky" className="absolute inset-0" data-sky={Math.floor(distance / 750) % 3}>
      <Sky />
      <Strip name="#run-ridge" offset={distance * .055} top={48} height={72} />
      <Lake />
      <Strip name="#run-woods" offset={distance * .26} top={60} height={104} />
      <Strip name="#run-track" offset={distance} top={152} height={28} />
    </span>
  )
}
