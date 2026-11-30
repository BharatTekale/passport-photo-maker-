/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { ActiveOutfit } from "../types";

export interface FormalOutfitPreset {
  id: string;
  name: string;
  shortName: string;
  category: "men" | "women";
  swatch: string;
  accent: string;
  svg: string;
}

function buildMenSuitSvg(opts: {
  jacketMain: string;
  jacketDark: string;
  lapel: string;
  shirt: string;
  tieMain: string;
  tieDark: string;
  noJacket?: boolean;
}): string {
  const { jacketMain, jacketDark, lapel, shirt, tieMain, tieDark, noJacket } = opts;

  if (noJacket) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="220" viewBox="0 0 400 220">
      <defs>
        <linearGradient id="sh" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${shirt}"/>
          <stop offset="100%" stop-color="#e2e8f0"/>
        </linearGradient>
        <linearGradient id="ti" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${tieMain}"/>
          <stop offset="100%" stop-color="${tieDark}"/>
        </linearGradient>
      </defs>
      <!-- Shirt shoulders & torso -->
      <path d="M12,220 C16,134 48,88 124,62 L154,48 L200,82 L246,48 L276,62 C352,88 384,134 388,220 Z" fill="url(#sh)" stroke="#cbd5e1" stroke-width="2"/>
      <!-- Center placket & buttons -->
      <path d="M192,86 L208,86 L208,220 L192,220 Z" fill="#f1f5f9" opacity="0.8"/>
      <line x1="200" y1="90" x2="200" y2="220" stroke="#cbd5e1" stroke-width="1.2"/>
      <!-- Shirt collar -->
      <path d="M148,46 L160,38 L199,78 L166,94 Z" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.5"/>
      <path d="M252,46 L240,38 L201,78 L234,94 Z" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.5"/>
      <!-- Neck shadow inside collar -->
      <path d="M158,39 Q200,56 242,39 L200,78 Z" fill="rgba(15,23,42,0.12)"/>
      <!-- Tie knot & blade -->
      <path d="M189,74 L211,74 L207,95 L193,95 Z" fill="${tieDark}"/>
      <path d="M193,94 L207,94 L218,220 L182,220 Z" fill="url(#ti)"/>
      <path d="M195,94 L200,220" stroke="rgba(255,255,255,0.18)" stroke-width="2"/>
    </svg>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="220" viewBox="0 0 400 220">
    <defs>
      <linearGradient id="jk" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${jacketMain}"/>
        <stop offset="100%" stop-color="${jacketDark}"/>
      </linearGradient>
      <linearGradient id="lp" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${lapel}"/>
        <stop offset="100%" stop-color="${jacketDark}"/>
      </linearGradient>
      <linearGradient id="ti" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${tieMain}"/>
        <stop offset="100%" stop-color="${tieDark}"/>
      </linearGradient>
    </defs>
    <!-- Crisp white shirt V-area -->
    <path d="M144,44 L256,44 L244,220 L156,220 Z" fill="${shirt}"/>
    <path d="M156,42 Q200,62 244,42 L200,82 Z" fill="rgba(15,23,42,0.14)"/>
    <!-- Shirt collar tips -->
    <path d="M148,44 L161,36 L199,78 L166,95 Z" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.3"/>
    <path d="M252,44 L239,36 L201,78 L234,95 Z" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.3"/>
    <!-- Tie -->
    <path d="M189,74 L211,74 L206,96 L194,96 Z" fill="${tieDark}"/>
    <path d="M194,95 L206,95 L218,220 L182,220 Z" fill="url(#ti)"/>
    <path d="M196,95 L200,220" stroke="rgba(255,255,255,0.16)" stroke-width="1.8"/>
    <!-- Left & Right Jacket Body -->
    <path d="M8,220 C14,132 42,84 118,58 L148,44 L199,205 L199,220 Z" fill="url(#jk)"/>
    <path d="M392,220 C386,132 358,84 282,58 L252,44 L201,205 L201,220 Z" fill="url(#jk)"/>
    <!-- Shoulder seams & subtle highlight -->
    <path d="M44,112 Q84,82 126,64" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="2"/>
    <path d="M356,112 Q316,82 274,64" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="2"/>
    <!-- Left & Right Notched Lapels -->
    <path d="M148,44 L126,64 L138,108 L124,116 L197,208 L170,104 Z" fill="url(#lp)" stroke="rgba(255,255,255,0.08)" stroke-width="1.2"/>
    <path d="M252,44 L274,64 L262,108 L276,116 L203,208 L230,104 Z" fill="url(#lp)" stroke="rgba(255,255,255,0.08)" stroke-width="1.2"/>
    <!-- Subtle chest pocket welt -->
    <path d="M266,154 L318,148 L319,156 L267,162 Z" fill="rgba(255,255,255,0.12)"/>
    <!-- Jacket center button -->
    <circle cx="200" cy="206" r="5" fill="${jacketDark}" stroke="rgba(255,255,255,0.22)" stroke-width="1"/>
  </svg>`;
}

function buildWomenBlazerSvg(opts: {
  jacketMain: string;
  jacketDark: string;
  lapel: string;
  blouse: string;
}): string {
  const { jacketMain, jacketDark, lapel, blouse } = opts;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="220" viewBox="0 0 400 220">
    <defs>
      <linearGradient id="wjk" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${jacketMain}"/>
        <stop offset="100%" stop-color="${jacketDark}"/>
      </linearGradient>
      <linearGradient id="wlp" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${lapel}"/>
        <stop offset="100%" stop-color="${jacketDark}"/>
      </linearGradient>
    </defs>
    <!-- Soft scoop-neck formal blouse -->
    <path d="M138,76 Q200,118 262,76 L254,220 L146,220 Z" fill="${blouse}"/>
    <path d="M142,78 Q200,118 258,78" fill="none" stroke="rgba(148,163,184,0.45)" stroke-width="2"/>
    <!-- Tailored Women's Blazer Body -->
    <path d="M22,220 C28,136 56,88 122,62 L148,48 L194,220 Z" fill="url(#wjk)"/>
    <path d="M378,220 C372,136 344,88 278,62 L252,48 L206,220 Z" fill="url(#wjk)"/>
    <!-- Sleek Shawl / Slim Lapels -->
    <path d="M148,48 L130,68 L146,120 L186,220 L198,220 L166,108 Z" fill="url(#wlp)" stroke="rgba(255,255,255,0.09)" stroke-width="1.2"/>
    <path d="M252,48 L270,68 L254,120 L214,220 L202,220 L234,108 Z" fill="url(#wlp)" stroke="rgba(255,255,255,0.09)" stroke-width="1.2"/>
    <!-- Subtle shoulder sheen -->
    <path d="M56,112 Q92,84 128,68" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="2"/>
    <path d="M344,112 Q308,84 272,68" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="2"/>
  </svg>`;
}

export const FORMAL_OUTFIT_PRESETS: FormalOutfitPreset[] = [
  {
    id: "men-navy-suit",
    name: "Men Navy Suit & Burgundy Tie",
    shortName: "Navy Suit",
    category: "men",
    swatch: "#1e3a5f",
    accent: "#9f1239",
    svg: buildMenSuitSvg({
      jacketMain: "#1e3a5f",
      jacketDark: "#0f223d",
      lapel: "#264975",
      shirt: "#f8fafc",
      tieMain: "#9f1239",
      tieDark: "#6b0d27",
    }),
  },
  {
    id: "men-charcoal-suit",
    name: "Men Charcoal Suit & Navy Tie",
    shortName: "Charcoal",
    category: "men",
    swatch: "#334155",
    accent: "#1d4ed8",
    svg: buildMenSuitSvg({
      jacketMain: "#334155",
      jacketDark: "#1e293b",
      lapel: "#475569",
      shirt: "#ffffff",
      tieMain: "#1d4ed8",
      tieDark: "#1e3a8a",
    }),
  },
  {
    id: "men-black-suit",
    name: "Men Black Suit & Black Tie",
    shortName: "Black Suit",
    category: "men",
    swatch: "#18181b",
    accent: "#3f3f46",
    svg: buildMenSuitSvg({
      jacketMain: "#27272a",
      jacketDark: "#09090b",
      lapel: "#3f3f46",
      shirt: "#ffffff",
      tieMain: "#27272a",
      tieDark: "#09090b",
    }),
  },
  {
    id: "men-white-shirt",
    name: "Men Formal White Shirt & Tie",
    shortName: "White Shirt",
    category: "men",
    swatch: "#f8fafc",
    accent: "#1e3a8a",
    svg: buildMenSuitSvg({
      jacketMain: "#ffffff",
      jacketDark: "#e2e8f0",
      lapel: "#ffffff",
      shirt: "#ffffff",
      tieMain: "#1e3a8a",
      tieDark: "#172554",
      noJacket: true,
    }),
  },
  {
    id: "women-navy-blazer",
    name: "Women Navy Formal Blazer",
    shortName: "Women Navy",
    category: "women",
    swatch: "#1e3a5f",
    accent: "#f8fafc",
    svg: buildWomenBlazerSvg({
      jacketMain: "#1e3a5f",
      jacketDark: "#0f223d",
      lapel: "#274c78",
      blouse: "#f8fafc",
    }),
  },
  {
    id: "women-black-blazer",
    name: "Women Black Formal Blazer",
    shortName: "Women Black",
    category: "women",
    swatch: "#18181b",
    accent: "#fef3c7",
    svg: buildWomenBlazerSvg({
      jacketMain: "#27272a",
      jacketDark: "#09090b",
      lapel: "#3f3f46",
      blouse: "#fffbeb",
    }),
  },
];

const svgImageCache = new Map<string, HTMLImageElement>();

export function getFormalOutfitImage(templateId: string): Promise<HTMLImageElement | null> {
  const cached = svgImageCache.get(templateId);
  if (cached && cached.complete && cached.naturalWidth > 0) {
    return Promise.resolve(cached);
  }
  const preset = FORMAL_OUTFIT_PRESETS.find((p) => p.id === templateId);
  if (!preset) return Promise.resolve(null);

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      svgImageCache.set(templateId, img);
      resolve(img);
    };
    img.onerror = () => resolve(null);
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(preset.svg)}`;
  });
}

export function createDefaultActiveOutfit(templateId: string): ActiveOutfit {
  return {
    templateId,
    scale: 1.0,
    rotate: 0,
    xOffset: 0,
    yOffset: 0,
    flipX: false,
    collarBlend: 0,
  };
}

/**
 * Draws the selected formal suit/blazer cleanly onto the lower shoulder zone of a passport canvas.
 * Call right after drawing the portrait and before drawing the Name+Date (DOP) strip.
 */
export function drawFormalOutfitOnCanvas(
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  outfit: ActiveOutfit,
  outfitImg: HTMLImageElement
) {
  const natW = outfitImg.naturalWidth || 400;
  const natH = outfitImg.naturalHeight || 220;
  const aspect = natH / Math.max(1, natW); // ~0.55
  const baseWidth = canvasWidth * 1.06 * Math.max(0.7, Math.min(1.45, outfit.scale));
  const baseHeight = baseWidth * aspect;

  // Default anchor: bottom edge slightly past bottom of passport frame so shoulders fill edge-to-edge
  const centerX = canvasWidth / 2 + (outfit.xOffset / 100) * canvasWidth;
  const bottomY = canvasHeight * 1.02 + (outfit.yOffset / 100) * canvasHeight;
  const topY = bottomY - baseHeight;

  const blendAmt = Math.max(0, Math.min(100, outfit.collarBlend || 0));
  let sourceDrawable: CanvasImageSource = outfitImg;

  if (blendAmt > 0 && typeof document !== "undefined") {
    const tmp = document.createElement("canvas");
    tmp.width = Math.max(1, Math.round(baseWidth));
    tmp.height = Math.max(1, Math.round(baseHeight));
    const tCtx = tmp.getContext("2d");
    if (tCtx) {
      tCtx.imageSmoothingEnabled = true;
      tCtx.imageSmoothingQuality = "high";
      tCtx.drawImage(outfitImg, 0, 0, tmp.width, tmp.height);
      // Gently feather the top collar transition so the neck blends smoothly into the shirt collar
      tCtx.globalCompositeOperation = "destination-in";
      const fadeEnd = Math.min(0.45, 0.1 + (blendAmt / 100) * 0.28);
      const grad = tCtx.createLinearGradient(0, 0, 0, tmp.height * fadeEnd);
      grad.addColorStop(0, "rgba(0,0,0,0.08)");
      grad.addColorStop(1, "rgba(0,0,0,1)");
      tCtx.fillStyle = grad;
      tCtx.fillRect(0, 0, tmp.width, tmp.height * fadeEnd);
      tCtx.fillStyle = "rgba(0,0,0,1)";
      tCtx.fillRect(0, tmp.height * fadeEnd, tmp.width, tmp.height);
      sourceDrawable = tmp;
    }
  }

  ctx.save();
  ctx.translate(centerX, topY + baseHeight / 2);
  if (outfit.rotate) {
    ctx.rotate((outfit.rotate * Math.PI) / 180);
  }
  if (outfit.flipX) {
    ctx.scale(-1, 1);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(sourceDrawable, -baseWidth / 2, -baseHeight / 2, baseWidth, baseHeight);
  ctx.restore();
}
