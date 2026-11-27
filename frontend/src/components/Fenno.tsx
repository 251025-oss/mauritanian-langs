// Fenno, la mascotte : un fennec (renard du désert) aux grandes oreilles, qui écoute et encourage.
// Dessin original en SVG, coloré par le thème (le chèche prend la couleur d'action).

type Mood = "happy" | "cheer" | "sad";

export default function Fenno({ size = 96, mood = "happy", label = "Fenno" }: { size?: number; mood?: Mood; label?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" role="img" aria-label={label} className="lg-fenno">
      <polygon points="16,62 28,4 56,46" fill="#E89A4C" />
      <polygon points="104,62 92,4 64,46" fill="#E89A4C" />
      <polygon points="24,54 31,16 49,44" fill="#FFD3B0" />
      <polygon points="96,54 89,16 71,44" fill="#FFD3B0" />
      <ellipse cx="60" cy="72" rx="40" ry="33" fill="#E89A4C" />
      <ellipse cx="60" cy="84" rx="27" ry="20" fill="#FFF3E0" />
      {mood === "cheer" ? (
        <>
          <path d="M39 68 Q45 61 51 68" stroke="#1B2340" strokeWidth="3.4" fill="none" strokeLinecap="round" />
          <path d="M69 68 Q75 61 81 68" stroke="#1B2340" strokeWidth="3.4" fill="none" strokeLinecap="round" />
        </>
      ) : (
        <>
          <circle cx="45" cy="68" r="7" fill="#1B2340" />
          <circle cx="75" cy="68" r="7" fill="#1B2340" />
          <circle cx="47.5" cy="65.5" r="2.4" fill="#FFFFFF" />
          <circle cx="77.5" cy="65.5" r="2.4" fill="#FFFFFF" />
        </>
      )}
      <ellipse cx="60" cy="81" rx="5.5" ry="4" fill="#1B2340" />
      {mood === "cheer" && <path d="M50 86 Q60 100 70 86 Z" fill="#C23B3F" />}
      {mood === "happy" && <path d="M53 88 Q60 95 67 88" stroke="#1B2340" strokeWidth="2.6" fill="none" strokeLinecap="round" />}
      {mood === "sad" && <path d="M53 93 Q60 86 67 93" stroke="#1B2340" strokeWidth="2.6" fill="none" strokeLinecap="round" />}
      <path d="M26 98 Q60 116 94 98 L96 108 Q60 126 24 108 Z" fill="var(--lg-primary)" />
      <polygon points="54,108 60,102 66,108 60,114" fill="#FFC83D" />
    </svg>
  );
}
