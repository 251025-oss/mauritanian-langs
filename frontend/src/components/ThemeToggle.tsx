// Bouton clair / sombre.
//   <ThemeToggle />          -> bouton rond (soleil / lune), pour une barre du haut
//   <ThemeToggle full />     -> sélecteur Clair | Sombre | Auto, pour la page Profil
import { useTheme, type ThemeChoice } from "../state/theme";

function Sun() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="4.5" />
      <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </svg>
  );
}
function Moon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" fill="currentColor" />
      <path d="m17 3 .6 1.4L19 5l-1.4.6L17 7l-.6-1.4L15 5l1.4-.6z" fill="currentColor" />
    </svg>
  );
}
function Auto() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" />
    </svg>
  );
}

const CHOICES: { value: ThemeChoice; label: string; Icon: () => JSX.Element }[] = [
  { value: "light", label: "Clair", Icon: Sun },
  { value: "dark", label: "Sombre", Icon: Moon },
  { value: "auto", label: "Auto", Icon: Auto },
];

export default function ThemeToggle({ full = false }: { full?: boolean }) {
  const { choice, theme, setTheme, toggleTheme } = useTheme();

  if (!full) {
    const dark = theme === "dark";
    return (
      <button
        type="button"
        className="lg-theme-btn"
        onClick={toggleTheme}
        aria-label={dark ? "Passer en mode clair" : "Passer en mode sombre"}
        title={dark ? "Mode clair" : "Mode sombre"}
      >
        {dark ? <Sun /> : <Moon />}
      </button>
    );
  }

  return (
    <div className="lg-segment" role="radiogroup" aria-label="Apparence">
      {CHOICES.map(({ value, label, Icon }) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={choice === value}
          className={choice === value ? "on" : ""}
          onClick={() => setTheme(value)}
        >
          <Icon />
          {label}
        </button>
      ))}
    </div>
  );
}
