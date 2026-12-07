import React from 'react';

export interface TvIconProps extends React.SVGProps<SVGSVGElement> {
  className?: string;
}

export type TvIconComponent = React.FC<TvIconProps>;

/**
 * LG webOS 24 / Solar Bold-Duotone Squircle Icon System (Option 3).
 *
 * Engineered for 10-foot living-room legibility and 60fps rendering on
 * LG webOS 4.0+ (Chromium 53+):
 * - 100% pure inline vector geometry (zero external icon fonts, zero <feGaussianBlur>)
 * - Uses even-odd negative-space cutouts + 36-42% currentColor duotone layers so icons
 *   adapt seamlessly to bright gradient hero cards, active cyan pills, and dark surfaces.
 */

/** Home — Bold-duotone squircle smart-home portal */
export const TvHomeIcon: TvIconComponent = ({ className = 'w-6 h-6', ...rest }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className} {...rest}>
    <path
      d="M9.5 13.5a2.5 2.5 0 0 1 5 0v8h-5v-8Z"
      fill="currentColor"
      fillOpacity={0.38}
    />
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M10.35 3.25a2.6 2.6 0 0 1 3.3 0l6.6 5.45c.63.52 1 1.3 1 2.12V17a4.5 4.5 0 0 1-4.5 4.5H14.5v-5.8a2.5 2.5 0 0 0-5 0v5.8H7.25A4.5 4.5 0 0 1 2.75 17v-6.18c0-.82.37-1.6 1-2.12l6.6-5.45Z"
      fill="currentColor"
    />
  </svg>
);

/** Live TV — Squircle widescreen OLED display + live broadcast wave cutout + duotone stand */
export const TvLiveIcon: TvIconComponent = ({ className = 'w-6 h-6', ...rest }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className} {...rest}>
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M6.5 3.5h11A4.5 4.5 0 0 1 22 8v5a4.5 4.5 0 0 1-4.5 4.5h-11A4.5 4.5 0 0 1 2 13V8a4.5 4.5 0 0 1 4.5-4.5Zm1.89 5.89a5.4 5.4 0 0 1 7.22 0 1 1 0 0 1-1.34 1.48 3.4 3.4 0 0 0-4.54 0 1 1 0 0 1-1.34-1.48ZM12 11.95a1.45 1.45 0 1 0 0 2.9 1.45 1.45 0 0 0 0-2.9Z"
      fill="currentColor"
    />
    <rect
      x="7"
      y="19.1"
      width="10"
      height="2.4"
      rx="1.2"
      fill="currentColor"
      fillOpacity={0.42}
    />
  </svg>
);

/** Movies (VOD) — Squircle cinema screen + duotone clapper top band + Play cutout */
export const TvMoviesIcon: TvIconComponent = ({ className = 'w-6 h-6', ...rest }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className} {...rest}>
    <path
      d="M7.5 3.75h9A5 5 0 0 1 21.35 7.6H2.65A5 5 0 0 1 7.5 3.75Z"
      fill="currentColor"
      fillOpacity={0.42}
    />
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M2.5 9.1h19v6.15a5 5 0 0 1-5 5h-9a5 5 0 0 1-5-5V9.1Zm7.65 2.85c0-.57.62-.93 1.12-.64l4.25 2.45c.5.29.5 1 0 1.29l-4.25 2.45c-.5.29-1.12-.07-1.12-.64v-4.9Z"
      fill="currentColor"
    />
  </svg>
);

/** Series — Stacked duotone season layer + solid squircle video card + Play cutout */
export const TvSeriesIcon: TvIconComponent = ({ className = 'w-6 h-6', ...rest }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className} {...rest}>
    <rect
      x="5"
      y="2.75"
      width="14"
      height="5.5"
      rx="2.75"
      fill="currentColor"
      fillOpacity={0.4}
    />
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M7.3 6.5h9.4a4.8 4.8 0 0 1 4.8 4.8v4.9a4.8 4.8 0 0 1-4.8 4.8H7.3a4.8 4.8 0 0 1-4.8-4.8v-4.9a4.8 4.8 0 0 1 4.8-4.8Zm2.9 4.85c0-.56.61-.91 1.1-.63l4.15 2.4c.48.28.48.98 0 1.26l-4.15 2.4c-.49.28-1.1-.07-1.1-.63v-4.8Z"
      fill="currentColor"
    />
  </svg>
);

/** TV Guide (EPG) — Duotone squircle schedule matrix + staggered solid broadcast slots */
export const TvGuideIcon: TvIconComponent = ({ className = 'w-6 h-6', ...rest }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className} {...rest}>
    <rect
      x="2.5"
      y="3.5"
      width="19"
      height="17"
      rx="5"
      fill="currentColor"
      fillOpacity={0.38}
    />
    <rect x="5.5" y="7.25" width="7.2" height="3" rx="1.5" fill="currentColor" />
    <rect
      x="14.2"
      y="7.25"
      width="4.3"
      height="3"
      rx="1.5"
      fill="currentColor"
      fillOpacity={0.72}
    />
    <rect x="5.5" y="12.25" width="13" height="3.1" rx="1.55" fill="currentColor" />
  </svg>
);

/** Settings — Duotone squircle control tile + contrasting dual studio sliders */
export const TvSettingsIcon: TvIconComponent = ({ className = 'w-6 h-6', ...rest }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className} {...rest}>
    <rect
      x="2.5"
      y="2.5"
      width="19"
      height="19"
      rx="5.5"
      fill="currentColor"
      fillOpacity={0.38}
    />
    <circle cx="9.2" cy="9" r="2.25" fill="currentColor" />
    <rect x="12.8" y="8" width="5.7" height="2" rx="1" fill="currentColor" />
    <rect x="5.5" y="14" width="5.7" height="2" rx="1" fill="currentColor" />
    <circle cx="14.8" cy="15" r="2.25" fill="currentColor" />
  </svg>
);

/** Playlists / Sources — Duotone squircle catalog block + solid channel rows & indicators */
export const TvPlaylistsIcon: TvIconComponent = ({ className = 'w-6 h-6', ...rest }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className} {...rest}>
    <rect
      x="2.5"
      y="3.75"
      width="19"
      height="16.5"
      rx="5"
      fill="currentColor"
      fillOpacity={0.38}
    />
    <circle cx="6.6" cy="9.4" r="1.25" fill="currentColor" />
    <rect x="9.2" y="8.2" width="9.1" height="2.4" rx="1.2" fill="currentColor" />
    <circle cx="6.6" cy="14.4" r="1.25" fill="currentColor" />
    <rect x="9.2" y="13.2" width="6.4" height="2.4" rx="1.2" fill="currentColor" />
  </svg>
);

/** Favorites — Plump squircle-curved bold heart */
export const TvFavoritesIcon: TvIconComponent = ({ className = 'w-6 h-6', ...rest }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className} {...rest}>
    <path
      d="M12 20.25C6.85 16.82 2.85 13.36 2.85 8.58A5.18 5.18 0 0 1 12 5.22a5.18 5.18 0 0 1 9.15 3.36c0 4.78-4 8.24-9.15 11.67Z"
      fill="currentColor"
    />
  </svg>
);

/** Search — Bold duotone lens with negative-space center cutout + thick rounded handle */
export const TvSearchIcon: TvIconComponent = ({ className = 'w-6 h-6', ...rest }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className} {...rest}>
    <circle cx="10.8" cy="10.8" r="4.1" fill="currentColor" fillOpacity={0.26} />
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M10.8 3.35a7.45 7.45 0 1 0 0 14.9 7.45 7.45 0 0 0 0-14.9Zm0 3.35a4.1 4.1 0 1 0 0 8.2 4.1 4.1 0 0 0 0-8.2Z"
      fill="currentColor"
    />
    <path
      d="M16.45 16.45L20.5 20.5"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
    />
  </svg>
);

/** Mobile QR / LAN Companion — Duotone squircle tile + 3 bold finder squircles + matrix dots */
export const TvQrIcon: TvIconComponent = ({ className = 'w-6 h-6', ...rest }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className} {...rest}>
    <rect
      x="2.5"
      y="2.5"
      width="19"
      height="19"
      rx="5.2"
      fill="currentColor"
      fillOpacity={0.34}
    />
    <rect x="5.5" y="5.5" width="5.2" height="5.2" rx="1.5" fill="currentColor" />
    <rect x="13.3" y="5.5" width="5.2" height="5.2" rx="1.5" fill="currentColor" />
    <rect x="5.5" y="13.3" width="5.2" height="5.2" rx="1.5" fill="currentColor" />
    <rect x="13.3" y="13.3" width="2.3" height="2.3" rx="0.7" fill="currentColor" />
    <rect x="16.2" y="16.2" width="2.3" height="2.3" rx="0.7" fill="currentColor" />
  </svg>
);

/** Parental Controls — Bold-duotone squircle shield with lock keyhole cutout */
export const TvShieldIcon: TvIconComponent = ({ className = 'w-6 h-6', ...rest }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className} {...rest}>
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M11.12 2.84a2.4 2.4 0 0 1 1.76 0l6.25 2.5A2.6 2.6 0 0 1 20.75 7.75v4.1c0 4.58-3.22 8.2-7.82 9.83a2.7 2.7 0 0 1-1.86 0C6.47 20.05 3.25 16.43 3.25 11.85v-4.1a2.6 2.6 0 0 1 1.62-2.41l6.25-2.5ZM12 8.75a1.85 1.85 0 0 0-1 3.4v2.1a1 1 0 1 0 2 0v-2.1a1.85 1.85 0 0 0-1-3.4Z"
      fill="currentColor"
    />
  </svg>
);

/** Smart DNS / Network — Duotone squircle tile + bold concentric signal arcs */
export const TvDnsIcon: TvIconComponent = ({ className = 'w-6 h-6', ...rest }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className} {...rest}>
    <rect
      x="2.5"
      y="2.5"
      width="19"
      height="19"
      rx="5.5"
      fill="currentColor"
      fillOpacity={0.36}
    />
    <path
      d="M6.4 10.1a8.2 8.2 0 0 1 11.2 0"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
    />
    <path
      d="M8.9 13a4.6 4.6 0 0 1 6.2 0"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
    />
    <circle cx="12" cy="16.1" r="1.5" fill="currentColor" />
  </svg>
);

/** Database & Cache — Stacked bold-duotone squircle storage modules */
export const TvStorageIcon: TvIconComponent = ({ className = 'w-6 h-6', ...rest }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className} {...rest}>
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M5.5 3.75h13a3 3 0 0 1 3 3v1.7a3 3 0 0 1-3 3h-13a3 3 0 0 1-3-3v-1.7a3 3 0 0 1 3-3Zm1.5 2.6a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5Z"
      fill="currentColor"
    />
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M5.5 12.75h13a3 3 0 0 1 3 3v1.5a3 3 0 0 1-3 3h-13a3 3 0 0 1-3-3v-1.5a3 3 0 0 1 3-3Zm1.5 2.5a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5Z"
      fill="currentColor"
      fillOpacity={0.46}
    />
  </svg>
);

/** Appearance & Theme — Duotone squircle tile + bold swatch dots */
export const TvPaletteIcon: TvIconComponent = ({ className = 'w-6 h-6', ...rest }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className} {...rest}>
    <rect
      x="2.5"
      y="2.5"
      width="19"
      height="19"
      rx="5.5"
      fill="currentColor"
      fillOpacity={0.36}
    />
    <circle cx="8.5" cy="9" r="2.1" fill="currentColor" />
    <circle cx="15.5" cy="9" r="2.1" fill="currentColor" fillOpacity={0.78} />
    <circle cx="8.5" cy="15.2" r="2.1" fill="currentColor" fillOpacity={0.78} />
    <rect x="13" y="13.6" width="5" height="3.2" rx="1.6" fill="currentColor" />
  </svg>
);

/** JSON Portal / API — Duotone squircle processor chip + bold terminal core */
export const TvPortalIcon: TvIconComponent = ({ className = 'w-6 h-6', ...rest }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className} {...rest}>
    <rect
      x="3.5"
      y="3.5"
      width="17"
      height="17"
      rx="5"
      fill="currentColor"
      fillOpacity={0.38}
    />
    <rect x="7.75" y="7.75" width="8.5" height="8.5" rx="2.4" fill="currentColor" />
  </svg>
);

/** About / System Info — Duotone squircle badge + bold info stem & dot */
export const TvInfoIcon: TvIconComponent = ({ className = 'w-6 h-6', ...rest }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className} {...rest}>
    <rect
      x="2.5"
      y="2.5"
      width="19"
      height="19"
      rx="5.5"
      fill="currentColor"
      fillOpacity={0.38}
    />
    <circle cx="12" cy="7.8" r="1.45" fill="currentColor" />
    <rect x="10.8" y="10.8" width="2.4" height="6.2" rx="1.2" fill="currentColor" />
  </svg>
);

/** Radio Interface — Bold-duotone squircle FM tuner with angled antenna & even-odd speaker/dial cutouts */
export const TvRadioIcon: TvIconComponent = ({ className = 'w-6 h-6', ...rest }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className} {...rest}>
    <path
      d="M5.9 7.6 15.8 3.2a1.1 1.1 0 1 1 .9 2.01L8.9 8.7H5.9V7.6Z"
      fill="currentColor"
      fillOpacity={0.42}
    />
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M6.4 7.5h11.2A4.4 4.4 0 0 1 22 11.9v4.7a4.4 4.4 0 0 1-4.4 4.4H6.4A4.4 4.4 0 0 1 2 16.6v-4.7a4.4 4.4 0 0 1 4.4-4.4Zm2.35 3.6a3.15 3.15 0 1 0 0 6.3 3.15 3.15 0 0 0 0-6.3Zm5.15.65a.9.9 0 0 0 0 1.8h4.2a.9.9 0 1 0 0-1.8h-4.2Zm0 3.2a.9.9 0 0 0 0 1.8h2.2a.9.9 0 1 0 0-1.8h-2.2Zm3.95.9a1.05 1.05 0 1 0 2.1 0 1.05 1.05 0 0 0-2.1 0Z"
      fill="currentColor"
    />
  </svg>
);
