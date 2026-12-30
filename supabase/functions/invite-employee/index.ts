// Fonction « invite-employee » — Espace équipe Marius & Fanny
// Crée le dossier d'un employé et lui envoie un courriel d'invitation pour choisir son mot de passe.
// Seule l'administratrice (connectée avec la validation en deux étapes) peut l'appeler.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });


// Vérifie l'appel : jeton valide, rôle « admin » et validation en deux étapes (aal2).
function jwtPayload(token: string) {
  try { const p = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"); return JSON.parse(atob(p + "=".repeat((4 - p.length % 4) % 4))); } catch { return {}; }
}
async function whoCalls(req: Request, db: any) {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return { user: null, isAdmin: false, why: "Session absente : reconnecte-toi." };
  const { data: u, error } = await db.auth.getUser(token);
  if (error || !u?.user) return { user: null, isAdmin: false, why: "Session expirée : déconnecte-toi, puis reconnecte-toi." };
  const { data: prof } = await db.from("profiles").select("role").eq("id", u.user.id).maybeSingle();
  const aal = jwtPayload(token).aal;
  const isAdmin = prof?.role === "admin" && aal === "aal2";
  const why = prof?.role !== "admin" ? "Ce compte n’est pas un compte administrateur." : aal !== "aal2" ? "Reconnecte-toi avec ton code à 6 chiffres (validation en deux étapes)." : "";
  return { user: u.user, isAdmin, why };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const siteUrl = Deno.env.get("SITE_URL") ?? "https://rh.mariusetfanny.com";

    // 1) Vérifier que l'appel vient bien de l'administratrice
    const admin = createClient(url, service, { auth: { persistSession: false } });
    const who = await whoCalls(req, admin);
    if (!who.isAdmin) return json({ error: "Accès refusé. " + who.why }, 403);
    const body = await req.json();
    const action = body.action ?? "invite";

    if (action === "resend") {
      const { data: emp } = await admin.from("employees").select("email").eq("id", body.employee_id).single();
      if (!emp) return json({ error: "Employé introuvable." }, 404);
      const { error } = await admin.auth.admin.inviteUserByEmail(emp.email, { redirectTo: siteUrl });
      if (error) {
        // Compte déjà actif : envoyer plutôt un lien pour choisir un nouveau mot de passe
        const { error: e2 } = await admin.auth.resetPasswordForEmail(emp.email, { redirectTo: siteUrl });
        if (e2) return json({ error: e2.message }, 400);
        return json({ ok: true, mode: "reset" });
      }
      return json({ ok: true, mode: "invite" });
    }

    if (action === "email") {
      // Corriger le courriel de connexion d'un employé
      const email = String(body.email ?? "").trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "Courriel invalide." }, 400);
      const { data: emp } = await admin.from("employees").select("id, email, user_id").eq("id", body.employee_id).single();
      if (!emp) return json({ error: "Employé introuvable." }, 404);
      if (emp.email === email) return json({ ok: true, mode: "same" });
      const { data: taken } = await admin.from("employees").select("id").eq("email", email).neq("id", emp.id).maybeSingle();
      if (taken) return json({ error: "Ce courriel est déjà utilisé par un autre employé." }, 400);
      let mode = "updated";
      let userId = emp.user_id;
      const { data: u } = userId ? await admin.auth.admin.getUserById(userId) : { data: null };
      if (!u?.user || !u.user.last_sign_in_at) {
        // Jamais connecté : on annule l'ancienne invitation et on en envoie une nouvelle à la bonne adresse
        if (u?.user) await admin.auth.admin.deleteUser(userId);
        const { data: inv, error: ei } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: siteUrl });
        if (ei) return json({ error: ei.message.includes("already") ? "Ce courriel est déjà utilisé." : ei.message }, 400);
        userId = inv.user.id; mode = "reinvited";
        await admin.from("profiles").upsert({ id: userId, role: "employee" });
      } else {
        // Déjà connecté : on change l'adresse de son compte (il garde son mot de passe)
        const { error: eu } = await admin.auth.admin.updateUserById(userId, { email, email_confirm: true });
        if (eu) return json({ error: eu.message.includes("already") ? "Ce courriel est déjà utilisé." : eu.message }, 400);
      }
      const { error: e5 } = await admin.from("employees").update({ email, user_id: userId }).eq("id", emp.id);
      if (e5) return json({ error: e5.message }, 400);
      return json({ ok: true, mode });
    }

    if (action === "delete") {
      // Supprimer définitivement un employé et tout son dossier
      const { data: emp } = await admin.from("employees").select("id, user_id").eq("id", body.employee_id).single();
      if (!emp) return json({ error: "Employé introuvable." }, 404);
      if (emp.user_id) {
        const { data: prof } = await admin.from("profiles").select("role").eq("id", emp.user_id).maybeSingle();
        if (prof?.role === "admin") return json({ error: "Ce compte est administrateur : il ne peut pas être supprimé ici." }, 400);
      }
      // Dossier protégé : contrat signé ou paye verrouillée → on garde le dossier (rendre inactif plutôt)
      const { count: nSigned } = await admin.from("contracts").select("id", { count: "exact", head: true }).eq("employee_id", emp.id).not("completed_at", "is", null);
      const { data: locked } = await admin.from("pay_periods").select("id").eq("locked", true);
      const lockedIds = (locked ?? []).map((p: { id: string }) => p.id);
      let nPaid = 0;
      if (lockedIds.length) {
        const { count: a } = await admin.from("pay_rows").select("employee_id", { count: "exact", head: true }).eq("employee_id", emp.id).in("period_id", lockedIds);
        const { count: b } = await admin.from("pay_buys").select("employee_id", { count: "exact", head: true }).eq("employee_id", emp.id).in("period_id", lockedIds);
        nPaid = (a ?? 0) + (b ?? 0);
      }
      if (nSigned || nPaid) return json({ error: `Ce dossier ne peut pas être supprimé : ${nSigned ? "il contient un contrat signé" : ""}${nSigned && nPaid ? " et " : ""}${nPaid ? "il fait partie d’une paye verrouillée" : ""}. Ces documents doivent être conservés. Rends plutôt l’employé inactif.` }, 400);
      // Fichiers (documents, pièces jointes) rangés dans le dossier de l'employé
      const bucket = admin.storage.from("docs");
      for (let i = 0; i < 50; i++) {
        const { data: files } = await bucket.list(emp.id, { limit: 100 });
        if (!files?.length) break;
        await bucket.remove(files.map((f: { name: string }) => `${emp.id}/${f.name}`));
      }
      const { error: ed } = await admin.from("employees").delete().eq("id", emp.id);
      if (ed) return json({ error: ed.message }, 400);
      if (emp.user_id) await admin.auth.admin.deleteUser(emp.user_id);
      return json({ ok: true });
    }

    // 2) Valider les champs
    const email = String(body.email ?? "").trim().toLowerCase();
    const first = String(body.first_name ?? "").trim();
    const last = String(body.last_name ?? "").trim();
    if (!email || !first || !last) return json({ error: "Prénom, nom et courriel sont obligatoires." }, 400);

    // 3) Envoyer l'invitation (crée le compte de connexion)
    const { data: inv, error: e3 } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: siteUrl });
    if (e3) return json({ error: e3.message.includes("already") ? "Ce courriel est déjà utilisé." : e3.message }, 400);
    const userId = inv.user.id;

    // 4) Créer le dossier, le profil et le salaire de départ
    const { data: emp, error: e4 } = await admin.from("employees").insert({
      user_id: userId, first_name: first, last_name: last, email,
      poste: body.poste ?? "", magasin: body.magasin ?? "Laval", tip_group: body.tip_group ?? "laval",
      start_date: body.start_date ?? new Date().toISOString().slice(0, 10),
    }).select().single();
    if (e4) { await admin.auth.admin.deleteUser(userId); return json({ error: e4.message }, 400); }
    await admin.from("profiles").upsert({ id: userId, role: "employee" });
    if (body.rate) await admin.from("salary_history").insert({ employee_id: emp.id, effective: emp.start_date, rate: body.rate, note: "Salaire à l’embauche" });

    return json({ ok: true, employee: emp });
  } catch (err) {
    return json({ error: String(err?.message ?? err) }, 500);
  }
});
