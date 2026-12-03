import { createJrf } from "@/app/actions";

export default async function NewJrf({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <>
      <h1>New job request</h1>
      <form className="card form" action={createJrf}>
        <p className="muted">Describe what is needed. Your department head evaluates it next and completes the Job Request Form.</p>
        <label>Title<input id="title" name="title" required maxLength={120} placeholder="e.g. Shading removal in courtyard" /></label>
        <label>What is needed and why<textarea id="description" name="description" required /></label>
        <div className="grid2">
          <label>Priority
            <select id="priority" name="priority" defaultValue="normal">
              <option value="normal">Normal</option>
              <option value="urgent">Urgent</option>
              <option value="legal">Legal obligation</option>
            </select>
          </label>
          <label>Reason for urgency or legal obligation<input id="priority_reason" name="priority_reason" placeholder="Required unless Normal" /></label>
        </div>
        {error && <p className="error">{error}</p>}
        <div className="row"><button type="submit">Save as draft</button><span className="muted">You submit it from the next page.</span></div>
      </form>
    </>
  );
}
