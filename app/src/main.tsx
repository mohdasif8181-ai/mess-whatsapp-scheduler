import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { PinglineApp } from "@/components/scheduler/pingline-app";
import { initNative } from "@/native";
import "./styles.css";

void initNative();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PinglineApp />
  </StrictMode>,
);
