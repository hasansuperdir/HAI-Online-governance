import { supabaseServer } from "@/lib/supabase/server";
import NewJrfForm from "./NewJrfForm";

export default async function NewJrf() {
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: me } = await supabase.from("profiles").select("department_id").eq("id", user!.id).single();
  return (
    <>
      <h1>New job request</h1>
      <NewJrfForm departmentId={me?.department_id ?? null} userId={user!.id} />
    </>
  );
}
