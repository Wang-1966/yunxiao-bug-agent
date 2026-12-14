import './GitIcon.css';

const maskImage = `url("${import.meta.env.BASE_URL}assets/git-branch.svg")`;

export function GitIcon() {
  return <span className="git-icon" aria-hidden="true" style={{ maskImage, WebkitMaskImage: maskImage }} />;
}
