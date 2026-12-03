// A collapsed section: title on the left, short live status on the right, chevron. Native <details>
// keeps typed values while closed and works with keyboard and screen readers.
export default function Section({ id, title, status, open, children }: {
  id: string; title: string; status?: string; open?: boolean; children: React.ReactNode;
}) {
  return (
    <details className="card sec" id={id} open={open}>
      <summary>
        <h2>{title}</h2>
        {status && <span className="sec-status">{status}</span>}
        <span className="chev" aria-hidden>›</span>
      </summary>
      <div className="sec-body">{children}</div>
    </details>
  );
}
