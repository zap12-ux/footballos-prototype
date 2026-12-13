import { Link } from 'react-router';
import { FocusOnNavigate } from '../app/FocusOnNavigate';
import { featureById, type FeatureId } from '../app/features';
import { RouteLine } from '../components/shell/Route';

/** Shown in place of any capability that has been designed but not built. */
export function UnderConstructionPage({ id }: { id: FeatureId }) {
  const f = featureById(id);
  return (
    <section className="uc" aria-labelledby="uc-heading" data-testid={`under-construction-${f.id}`}>
      <FocusOnNavigate title={`${f.title} · FootballOS`} />
      <p className="eyebrow">
        <span className="status soon">◔ Under construction</span>
      </p>
      <h1 id="uc-heading" className="uc-title">
        {f.title}
      </h1>
      <p>{f.summary}</p>
      <RouteLine state="pending" label="Route not finished yet" />
      <h2 className="small">Planned for this page</h2>
      <ul>
        {f.planned.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
      <p className="uc-foot">
        This capability is designed but not built yet. Nothing on this page saves or sends data.{' '}
        <Link to="/app">Back to the dashboard</Link>
      </p>
    </section>
  );
}
