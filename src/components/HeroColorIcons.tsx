import React, { useId } from "react";

interface ColorIconProps {
  className?: string;
}

/**
 * Colorful glossy-flat emoji-style studio icon for Passport Photo Print.
 */
export const PassportColorIcon: React.FC<ColorIconProps> = ({
  className = "h-7 w-7",
}) => {
  const uid = useId();
  const bgId = `pp-bg-${uid}`;
  const suitId = `pp-suit-${uid}`;
  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id={bgId} x1="4" y1="3" x2="32" y2="33" gradientUnits="userSpaceOnUse">
          <stop stopColor="#38BDF8" />
          <stop offset="1" stopColor="#0284C7" />
        </linearGradient>
        <linearGradient id={suitId} x1="18" y1="21" x2="18" y2="31" gradientUnits="userSpaceOnUse">
          <stop stopColor="#1E3A8A" />
          <stop offset="1" stopColor="#1E40AF" />
        </linearGradient>
      </defs>
      {/* Glossy photo border */}
      <rect x="4" y="3" width="28" height="30" rx="6" fill="#FFFFFF" stroke="#CBD5E1" strokeWidth="1.2" />
      {/* Sky-blue studio backdrop */}
      <rect x="6.5" y="5.5" width="23" height="25" rx="4" fill={`url(#${bgId})`} />
      {/* Soft top studio sheen */}
      <path d="M6.5 9.5C6.5 7.29 8.29 5.5 10.5 5.5H25.5C27.71 5.5 29.5 7.29 29.5 9.5V11.5C24 14.5 12 14.5 6.5 11.5V9.5Z" fill="#FFFFFF" fillOpacity="0.22" />
      {/* Shoulders / formal coat */}
      <path
        d="M9.5 30.5C10.2 25.2 13.5 22.8 18 22.8C22.5 22.8 25.8 25.2 26.5 30.5H9.5Z"
        fill={`url(#${suitId})`}
      />
      {/* Crisp white collar & amber tie */}
      <path d="M15.4 22.9L18 27L20.6 22.9H15.4Z" fill="#FFFFFF" />
      <path d="M17.2 24.4L18 27.6L18.8 24.4L18 23.4L17.2 24.4Z" fill="#F59E0B" />
      {/* Neck & face */}
      <rect x="16" y="19.6" width="4" height="3.8" rx="1.6" fill="#FDBA74" />
      <circle cx="18" cy="15.5" r="5" fill="#FED7AA" />
      {/* Hair */}
      <path
        d="M13 15.2C13 11.9 15.2 9.9 18.2 9.9C21.1 9.9 23.1 11.9 23.1 15.2C22 13.5 20.5 12.8 18.2 12.8C15.9 12.8 14.3 13.5 13 15.2Z"
        fill="#1E293B"
      />
      {/* Warm smile & eyes */}
      <circle cx="16.3" cy="15.5" r="0.7" fill="#1E293B" />
      <circle cx="19.7" cy="15.5" r="0.7" fill="#1E293B" />
      <path d="M16.5 17.7C17.2 18.4 18.8 18.4 19.5 17.7" stroke="#9A3412" strokeWidth="1" strokeLinecap="round" />
      {/* Camera flash sparkle */}
      <path d="M29 2.5L29.9 5.1L32.5 6L29.9 6.9L29 9.5L28.1 6.9L25.5 6L28.1 5.1L29 2.5Z" fill="#FACC15" />
    </svg>
  );
};

/**
 * Colorful glossy-flat emoji-style studio icon for Complete PDF Suite.
 */
export const PdfColorIcon: React.FC<ColorIconProps> = ({
  className = "h-7 w-7",
}) => {
  const uid = useId();
  const docId = `pdf-doc-${uid}`;
  const badgeId = `pdf-badge-${uid}`;
  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id={docId} x1="6" y1="3" x2="29" y2="33" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FB7185" />
          <stop offset="0.55" stopColor="#EF4444" />
          <stop offset="1" stopColor="#B91C1C" />
        </linearGradient>
        <linearGradient id={badgeId} x1="22" y1="21" x2="33" y2="33" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FDE047" />
          <stop offset="1" stopColor="#F59E0B" />
        </linearGradient>
      </defs>
      {/* Red PDF paper body */}
      <path
        d="M8.5 3.5H21.2L29.5 11.8V28.5C29.5 30.71 27.71 32.5 25.5 32.5H8.5C6.29 32.5 4.5 30.71 4.5 28.5V7.5C4.5 5.29 6.29 3.5 8.5 3.5Z"
        fill={`url(#${docId})`}
      />
      {/* Folded corner */}
      <path d="M21.2 3.5V9.5C21.2 10.77 22.23 11.8 23.5 11.8H29.5L21.2 3.5Z" fill="#FECDD3" />
      {/* Subtle document lines */}
      <rect x="8.5" y="10.5" width="9" height="2" rx="1" fill="#FFFFFF" fillOpacity="0.65" />
      <rect x="8.5" y="14.5" width="13" height="2" rx="1" fill="#FFFFFF" fillOpacity="0.45" />
      {/* Crisp white PDF ribbon */}
      <rect x="6.5" y="19.5" width="19" height="8.5" rx="3" fill="#FFFFFF" />
      <text
        x="16"
        y="25.8"
        textAnchor="middle"
        fill="#DC2626"
        fontSize="6.7"
        fontWeight="900"
        fontFamily="system-ui, -apple-system, sans-serif"
      >
        PDF
      </text>
      {/* Golden verified seal */}
      <circle cx="27.5" cy="27.5" r="5.5" fill={`url(#${badgeId})`} stroke="#FFFFFF" strokeWidth="1.4" />
      <path
        d="M25.2 27.6L26.8 29.2L30 25.9"
        stroke="#78350F"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};

/**
 * Colorful glossy-flat emoji-style studio icon for Aadhaar / PAN Smart PVC Card.
 */
export const AadhaarPanColorIcon: React.FC<ColorIconProps> = ({
  className = "h-7 w-7",
}) => {
  const uid = useId();
  const topId = `id-top-${uid}`;
  const botId = `id-bot-${uid}`;
  const chipId = `id-chip-${uid}`;
  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id={topId} x1="3" y1="6" x2="33" y2="12" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FB923C" />
          <stop offset="1" stopColor="#EA580C" />
        </linearGradient>
        <linearGradient id={botId} x1="3" y1="26" x2="33" y2="30" gradientUnits="userSpaceOnUse">
          <stop stopColor="#34D399" />
          <stop offset="1" stopColor="#059669" />
        </linearGradient>
        <linearGradient id={chipId} x1="24" y1="15" x2="30" y2="21" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FDE047" />
          <stop offset="1" stopColor="#D97706" />
        </linearGradient>
      </defs>
      {/* PVC Card Base */}
      <rect x="2.5" y="6" width="31" height="24" rx="5" fill="#FFFFFF" stroke="#CBD5E1" strokeWidth="1.2" />
      {/* Saffron header strip */}
      <path d="M2.5 11C2.5 8.24 4.74 6 7.5 6H28.5C31.26 6 33.5 8.24 33.5 11V11.8H2.5V11Z" fill={`url(#${topId})`} />
      {/* Emerald footer strip */}
      <path d="M2.5 25.8H33.5V26.5C33.5 28.43 31.93 30 30 30H6C4.07 30 2.5 28.43 2.5 26.5V25.8Z" fill={`url(#${botId})`} />
      {/* Photo avatar box */}
      <rect x="5.5" y="14" width="8.5" height="9.5" rx="2.2" fill="#DBEAFE" stroke="#60A5FA" strokeWidth="0.9" />
      <circle cx="9.75" cy="17.3" r="2" fill="#2563EB" />
      <path d="M6.7 22.8C7.1 20.8 8.3 20 9.75 20C11.2 20 12.4 20.8 12.8 22.8H6.7Z" fill="#1D4ED8" />
      {/* ID details lines */}
      <rect x="16" y="15" width="7.5" height="2.1" rx="1" fill="#334155" />
      <rect x="16" y="18.6" width="6" height="1.8" rx="0.9" fill="#94A3B8" />
      <rect x="16" y="21.7" width="8.5" height="1.8" rx="0.9" fill="#F97316" />
      {/* Gold EMV Smart Chip */}
      <rect x="25.2" y="14.5" width="5.6" height="4.8" rx="1.2" fill={`url(#${chipId})`} />
      <path d="M25.2 16.9H30.8M28 14.5V19.3" stroke="#92400E" strokeWidth="0.7" strokeOpacity="0.6" />
    </svg>
  );
};

/**
 * Colorful glossy-flat emoji-style studio icon for Document Scanner.
 */
export const DocScanColorIcon: React.FC<ColorIconProps> = ({
  className = "h-7 w-7",
}) => {
  const uid = useId();
  const beamId = `scan-beam-${uid}`;
  const frameId = `scan-frame-${uid}`;
  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id={beamId} x1="4" y1="18" x2="32" y2="18" gradientUnits="userSpaceOnUse">
          <stop stopColor="#06B6D4" />
          <stop offset="0.5" stopColor="#10B981" />
          <stop offset="1" stopColor="#06B6D4" />
        </linearGradient>
        <linearGradient id={frameId} x1="4" y1="4" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop stopColor="#0EA5E9" />
          <stop offset="1" stopColor="#0D9488" />
        </linearGradient>
      </defs>
      {/* Soft teal backdrop */}
      <rect x="3" y="3" width="30" height="30" rx="8" fill="#CCFBF1" />
      {/* Crisp white document */}
      <rect x="8.5" y="6.5" width="19" height="23" rx="3" fill="#FFFFFF" stroke="#5EEAD4" strokeWidth="1.1" />
      {/* Document text lines */}
      <rect x="11.5" y="10.2" width="9" height="2" rx="1" fill="#0EA5E9" />
      <rect x="11.5" y="14" width="13" height="1.8" rx="0.9" fill="#94A3B8" />
      <rect x="11.5" y="21.5" width="13" height="1.8" rx="0.9" fill="#94A3B8" />
      <rect x="11.5" y="25" width="8.5" height="1.8" rx="0.9" fill="#CBD5E1" />
      {/* Four corner crop brackets */}
      <path d="M6 11V7.5C6 6.67 6.67 6 7.5 6H11" stroke={`url(#${frameId})`} strokeWidth="2.4" strokeLinecap="round" />
      <path d="M25 6H28.5C29.33 6 30 6.67 30 7.5V11" stroke={`url(#${frameId})`} strokeWidth="2.4" strokeLinecap="round" />
      <path d="M6 25V28.5C6 29.33 6.67 30 7.5 30H11" stroke={`url(#${frameId})`} strokeWidth="2.4" strokeLinecap="round" />
      <path d="M25 30H28.5C29.33 30 30 29.33 30 28.5V25" stroke={`url(#${frameId})`} strokeWidth="2.4" strokeLinecap="round" />
      {/* Bright glowing laser scan beam */}
      <rect x="4.5" y="16.8" width="27" height="3" rx="1.5" fill={`url(#${beamId})`} />
      <rect x="6" y="17.8" width="24" height="1" rx="0.5" fill="#ECFEFF" />
    </svg>
  );
};

/**
 * Colorful glossy-flat emoji-style studio icon for MB → KB Compressor.
 */
export const CompressColorIcon: React.FC<ColorIconProps> = ({
  className = "h-7 w-7",
}) => {
  const uid = useId();
  const cardId = `cmp-card-${uid}`;
  const hillId = `cmp-hill-${uid}`;
  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id={cardId} x1="4" y1="4" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop stopColor="#A855F7" />
          <stop offset="0.55" stopColor="#7C3AED" />
          <stop offset="1" stopColor="#EC4899" />
        </linearGradient>
        <linearGradient id={hillId} x1="9" y1="19" x2="27" y2="29" gradientUnits="userSpaceOnUse">
          <stop stopColor="#4ADE80" />
          <stop offset="1" stopColor="#16A34A" />
        </linearGradient>
      </defs>
      {/* Vivid purple-pink tile */}
      <rect x="3" y="3" width="30" height="30" rx="8" fill={`url(#${cardId})`} />
      {/* Inner photo card */}
      <rect x="9.5" y="8" width="17" height="20" rx="3.2" fill="#FEF3C7" stroke="#FFFFFF" strokeWidth="1.2" />
      {/* Bright sun */}
      <circle cx="14.5" cy="13.5" r="2.3" fill="#F59E0B" />
      {/* Scenic emerald mountains */}
      <path d="M10.2 26.8L15.4 19.6L19.2 23.6L21.8 20.6L25.8 26.8H10.2Z" fill={`url(#${hillId})`} />
      {/* Left inward compression arrow */}
      <path d="M3.5 18H9.5M7.2 15.3L9.8 18L7.2 20.7" stroke="#FDE047" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
      {/* Right inward compression arrow */}
      <path d="M32.5 18H26.5M28.8 15.3L26.2 18L28.8 20.7" stroke="#FDE047" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
};
