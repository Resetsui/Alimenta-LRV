"use client";

import { useSession } from "next-auth/react";
import { useEffect } from "react";
import { LoginView } from "@/components/login-view";
import { MainApp } from "@/components/main-app";
import { useApp } from "@/store/app-store";
import { LoaderCircle } from "lucide-react";

export default function Page() {
  const { data: session, status } = useSession();
  const setMe = useApp((s) => s.setMe);

  useEffect(() => {
    if (status === "unauthenticated") setMe(null);
  }, [status, setMe]);

  if (status === "loading") {
    return (
      <div className="min-h-screen grid place-items-center bg-background">
        <div className="flex flex-col items-center gap-3 text-muted-foreground">
          <LoaderCircle className="w-6 h-6 animate-spin" />
          <span className="text-sm">carregando…</span>
        </div>
      </div>
    );
  }

  if (!session) return <LoginView />;
  return <MainApp />;
}
