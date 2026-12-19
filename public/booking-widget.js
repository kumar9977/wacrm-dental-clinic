/*!
 * Clinic "Book on WhatsApp" button.
 *
 * Paste on any website:
 *   <script src="https://YOUR-CRM-DOMAIN/booking-widget.js"
 *           data-phone="919876543210" async></script>
 *
 * Options (all optional except data-phone):
 *   data-text      message pre-typed for the patient   (default "hi")
 *   data-label     button label                         (default "Book appointment")
 *   data-color     button colour                        (default "#25D366")
 *   data-position  "right" | "left"                     (default "right")
 *   data-greeting  small bubble shown above the button  (default none)
 *
 * Any element with the attribute `data-wa-book` also opens the chat,
 * so you can turn your own "Book now" buttons into WhatsApp bookings.
 */
(function () {
  var script = document.currentScript
  if (!script) return
  var phone = (script.getAttribute('data-phone') || '').replace(/[^\d]/g, '')
  if (!phone) return console.warn('[booking-widget] data-phone is required')
  var text = script.getAttribute('data-text') || 'hi'
  var label = script.getAttribute('data-label') || 'Book appointment'
  var color = script.getAttribute('data-color') || '#25D366'
  var side = script.getAttribute('data-position') === 'left' ? 'left' : 'right'
  var greeting = script.getAttribute('data-greeting')
  var href = 'https://wa.me/' + phone + '?text=' + encodeURIComponent(text)

  function open(e) {
    if (e) e.preventDefault()
    window.open(href, '_blank', 'noopener')
  }

  var css =
    '.wab-wrap{position:fixed;bottom:22px;' + side + ':22px;z-index:2147483000;display:flex;flex-direction:column;align-items:' +
    (side === 'left' ? 'flex-start' : 'flex-end') +
    ';gap:10px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}' +
    '.wab-btn{display:inline-flex;align-items:center;gap:10px;border:0;cursor:pointer;color:#fff;background:' + color +
    ';padding:13px 20px 13px 16px;border-radius:999px;font-size:15px;font-weight:600;letter-spacing:.01em;' +
    'box-shadow:0 10px 30px -8px rgba(0,0,0,.35),0 0 0 0 ' + color + '66;animation:wab-pulse 2.6s infinite;transition:transform .15s ease}' +
    '.wab-btn:hover{transform:translateY(-2px)}' +
    '.wab-btn svg{width:22px;height:22px;flex:none}' +
    '.wab-bubble{max-width:240px;background:#fff;color:#111;font-size:13.5px;line-height:1.4;padding:10px 14px;border-radius:14px;' +
    'box-shadow:0 10px 30px -10px rgba(0,0,0,.3);cursor:pointer}' +
    '@keyframes wab-pulse{0%{box-shadow:0 10px 30px -8px rgba(0,0,0,.35),0 0 0 0 ' + color + '66}' +
    '70%{box-shadow:0 10px 30px -8px rgba(0,0,0,.35),0 0 0 14px ' + color + '00}100%{box-shadow:0 10px 30px -8px rgba(0,0,0,.35),0 0 0 0 ' + color + '00}}' +
    '@media (max-width:480px){.wab-btn span{display:none}.wab-btn{padding:15px}}'

  var style = document.createElement('style')
  style.textContent = css
  document.head.appendChild(style)

  var wrap = document.createElement('div')
  wrap.className = 'wab-wrap'
  if (greeting) {
    var bubble = document.createElement('div')
    bubble.className = 'wab-bubble'
    bubble.textContent = greeting
    bubble.addEventListener('click', open)
    wrap.appendChild(bubble)
  }
  var btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'wab-btn'
  btn.setAttribute('aria-label', label + ' on WhatsApp')
  btn.innerHTML =
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.5 14.4c-.3-.1-1.7-.8-2-.9-.3-.1-.5-.1-.7.1-.2.3-.8.9-.9 1.1-.2.2-.3.2-.6.1-.3-.1-1.2-.5-2.3-1.4-.9-.8-1.4-1.7-1.6-2-.2-.3 0-.5.1-.6l.4-.5c.1-.2.2-.3.3-.5.1-.2 0-.4 0-.5l-.9-2.2c-.2-.6-.5-.5-.7-.5h-.6c-.2 0-.5.1-.8.4-.3.3-1 1-1 2.5s1.1 2.9 1.2 3.1c.1.2 2.1 3.2 5.1 4.5.7.3 1.3.5 1.7.6.7.2 1.4.2 1.9.1.6-.1 1.7-.7 2-1.4.2-.7.2-1.3.2-1.4-.1-.1-.3-.2-.6-.3M12 21.8c-1.8 0-3.5-.5-5-1.4l-.4-.2-3.7 1 1-3.6-.2-.4A9.8 9.8 0 0 1 2.2 12C2.2 6.6 6.6 2.2 12 2.2c2.6 0 5.1 1 6.9 2.9a9.7 9.7 0 0 1 2.9 6.9c0 5.4-4.4 9.8-9.8 9.8m8.4-18.2A11.8 11.8 0 0 0 12 0C5.4 0 .1 5.3.1 11.9c0 2.1.6 4.1 1.6 5.9L0 24l6.3-1.7c1.7.9 3.7 1.4 5.7 1.4 6.6 0 11.9-5.3 11.9-11.9 0-3.2-1.2-6.2-3.5-8.4"/></svg>' +
    '<span></span>'
  btn.querySelector('span').textContent = label
  btn.addEventListener('click', open)
  wrap.appendChild(btn)

  function mount() {
    document.body.appendChild(wrap)
    var hooks = document.querySelectorAll('[data-wa-book]')
    for (var i = 0; i < hooks.length; i++) hooks[i].addEventListener('click', open)
  }
  if (document.body) mount()
  else document.addEventListener('DOMContentLoaded', mount)
})()
