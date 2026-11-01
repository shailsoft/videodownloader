import { Routes, Route } from "react-router-dom";
import Navbar from "./components/Navbar.jsx";
import Footer from "./components/Footer.jsx";
import Home from "./pages/Home.jsx";
import Download from "./pages/Download.jsx";
import Animate from "./pages/Animate.jsx";
import About from "./pages/About.jsx";
import LiveCam from "./pages/LiveCam.jsx";
import NotFound from "./pages/NotFound.jsx";

export default function App() {
  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <main className="flex-1">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/download" element={<Download />} />
          <Route path="/animate" element={<Animate />} />
          <Route path="/about" element={<About />} />
          <Route path="/livecam" element={<LiveCam />} />
          <Route path="/livcam" element={<LiveCam />} />
          <Route path="/social-media" element={<Download />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>
      <Footer />
    </div>
  );
}
