import { Navigate, Route, Routes } from "react-router-dom";
import Layout from "./components/Layout";
import Languages, { Welcome } from "./pages/Languages";
import Learn from "./pages/Learn";
import Lesson from "./pages/Lesson";
import Study from "./pages/Study";
import Profile from "./pages/Profile";
import { useProgress } from "./state/progress";

export default function App() {
  const { state } = useProgress();
  return (
    <Routes>
      <Route path="/" element={state.language ? <Navigate to="/apprendre" replace /> : <Welcome />} />
      <Route element={<Layout />}>
        <Route path="/apprendre" element={<Learn />} />
        <Route path="/langues" element={<Languages />} />
        <Route path="/profil" element={<Profile />} />
      </Route>
      {/* Plein écran, sans barre de navigation :
          /etude/… = leçon (étudier les mots), /lecon/… = pratique (QCM de traduction) */}
      <Route path="/etude/:courseId/:key" element={<Study />} />
      <Route path="/lecon/:courseId/:key" element={<Lesson />} />
      {/* Anciennes adresses /lecon/0 … : retour au parcours */}
      <Route path="/lecon/:index" element={<Navigate to="/apprendre" replace />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
