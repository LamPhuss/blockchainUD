import { NeedSignIn } from '../components/Gate.jsx';
import { ProjectList } from './Explore.jsx';
import { Link } from '../router.jsx';

export function Me() {
  return (
    <div className="wrap">
      <p className="kicker"><i />My projects</p>
      <h1 style={{ font: '900 clamp(36px,5vw,64px)/1 var(--display)', letterSpacing: '-0.045em', margin: '10px 0 26px' }}>What you launched</h1>
      <NeedSignIn text="Sign in to see the raises and collections you created.">
        <div className="actions" style={{ marginBottom: 22 }}>
          <Link className="btn btn--ink btn--sm" to="/create/raise"><span className="btn__mark" />New token raise</Link>
          <Link className="btn btn--line btn--sm" to="/create/collection">New NFT collection</Link>
        </div>
        <ProjectList kind={null} q="" mine />
      </NeedSignIn>
    </div>
  );
}
