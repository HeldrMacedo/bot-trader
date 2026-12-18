"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Sidebar from "./components/SideBar";
import { getUser } from "@/app/services/userService";
import { flushPendingOperations, setPageOwner } from "@/app/services/botOperationPersistence";

export default function HomeLayout({ children }) {
  const [auth, setAuth] = useState(null);
  const router = useRouter();

  useEffect(() => {
    setPageOwner(); // antes da espera: outra aba pode trocar o login enquanto o servidor responde
    const fetchUser = async () => {
      const user = await getUser();
      if (!user) {
        router.replace("/login");
        return;
      }
      setAuth(user);
      flushPendingOperations(); // operações reais cuja gravação falhou antes
    };
    fetchUser();
  }, [router]);

  useEffect(() => {
    window.addEventListener("online", flushPendingOperations);
    return () => window.removeEventListener("online", flushPendingOperations);
  }, []);

  return (
    <div className="flex min-h-screen bg-[#0d0a18]">
      <Sidebar auth={auth} setAuth={setAuth}>
        {children}
      </Sidebar>
    </div>
  );
}
