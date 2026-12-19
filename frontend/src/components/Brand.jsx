import jarvisLogo from '../assets/jarvis-logo.jpg'
import accLogo from '../assets/acc-logo.png'
import aiubLogo from '../assets/aiub-logo.png'

export { jarvisLogo, accLogo, aiubLogo }

export default function Brand({ subtitle }) {
  return (
    <div className="brand">
      <span className="brand__main">
        <img src={jarvisLogo} alt="" />
      </span>
      <div className="brand__text">
        <strong>Captcha Cracking</strong>
        {subtitle && <span>{subtitle}</span>}
      </div>
      <span className="brand__divider" />
      <img className="brand__sub" src={aiubLogo} alt="" />
      <img className="brand__sub" src={accLogo} alt="" />
    </div>
  )
}
