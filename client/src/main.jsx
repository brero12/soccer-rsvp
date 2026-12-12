import React from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import "./index.css";
import GamePage from "./pages/GamePage";
import AdminLayout from "./pages/admin/AdminLayout";
import AdminHome from "./pages/admin/AdminHome";
import GamesList from "./pages/admin/GamesList";
import GameForm from "./pages/admin/GameForm";
import Landing from "./pages/Landing";
import GameRoster from "./pages/admin/GameRoster";
import Results from "./pages/Results";
import Profile from "./pages/Profile";
import Feedback from "./pages/Feedback";

createRoot(document.getElementById("root")).render(
  <BrowserRouter>
    <Routes>
      <Route path="/c/:slug/g/:gameId" element={<GamePage />} />
      <Route path="/admin" element={<AdminLayout />}>
        <Route index element={<AdminHome />} />
        <Route path="games" element={<GamesList />} />
        <Route path="games/new" element={<GameForm />} />
        <Route path="games/:id/edit" element={<GameForm />} />
        <Route path="games/:id/roster" element={<GameRoster />} />
      </Route>
      <Route path="/c/:slug/results" element={<Results />} />
      <Route path="/profile" element={<Profile />} />
      <Route path="/c/:slug/g/:gameId/feedback" element={<Feedback />} />
      <Route path="*" element={<Landing />} />
    </Routes>
  </BrowserRouter>
);