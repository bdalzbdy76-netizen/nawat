const { useEffect, useState } = React;

const SUPPORT_PHONE = '963981994712';
const SUPPORT_DISPLAY_PHONE = '0981994712';
const roomImage = 'https://images.unsplash.com/photo-1600210492486-724fe5c67fb0?auto=format&fit=crop&w=1500&q=85';

const roomItems = [
  { id: 1, name: 'كنبة مودرن', category: 'أثاث · قماش محايد', price: '$850 – $1,200', pinClass: 'pin-1' },
  { id: 2, name: 'طاولة قهوة', category: 'طاولات · خشب طبيعي', price: '$180 – $320', pinClass: 'pin-2' },
  { id: 3, name: 'إضاءة معلّقة', category: 'إنارة · لمسة دافئة', price: '$120 – $240', pinClass: 'pin-3' },
  { id: 4, name: 'سجادة ناعمة', category: 'أقمشة · نسيج يدوي', price: '$160 – $280', pinClass: 'pin-4' }
];

const faqs = [
  {
    question: 'كيف يعمل تصميم الغرفة بالذكاء الاصطناعي؟',
    answer: 'ترفع صورة واضحة للمكان، ثم تختار النمط والخامات. ينشئ الذكاء الاصطناعي تصورًا بصريًا مستوحى من صورتك، لتستكشف الفكرة قبل البدء بالتنفيذ.'
  },
  {
    question: 'هل النتيجة مطابقة تمامًا للتنفيذ؟',
    answer: 'التصميم تصور أولي يساعدك على رؤية الاتجاه العام والأثاث المقترح. قد تختلف الألوان والمقاسات والتفاصيل عن الواقع؛ لذلك ننصح بقياس الغرفة ومراجعة المورد قبل الشراء.'
  },
  {
    question: 'هل الأسعار نهائية؟',
    answer: 'لا، الأسعار المعروضة نطاقات تقديرية بالدولار للمقارنة والتخطيط فقط. السعر النهائي يتحدد بعد اختيار المقاسات والخامات ومراجعة التوفر وأجور النقل والتركيب محليًا.'
  },
  {
    question: 'ما نوع الصور المناسبة؟ وهل تُرسل الصورة إلى السحابة؟',
    answer: 'استخدم صورة حديثة وواضحة تُظهر الغرفة من زاوية واسعة وبإضاءة جيدة. عند طلب تصميم الذكاء الاصطناعي، تُرسل الصورة إلى خدمة Gemini عبر الخادم لمعالجتها؛ تجنب رفع صور تحتوي على معلومات شخصية حساسة.'
  }
];

function Icon({ name, className = '' }) {
  const paths = {
    arrow: <><path d="M7 17 17 7M7 7h10v10" /></>,
    chevron: <path d="m9 18 6-6-6-6" />,
    sparkle: <><path d="m12 3 1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2L12 3Z" /><path d="m19 14 .9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9L19 14Z" /></>,
    upload: <><path d="M12 16V4m0 0L7 9m5-5 5 5" /><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></>,
    palette: <><path d="M12 3a9 9 0 1 0 0 18h1.3a2 2 0 0 0 1.5-3.3 1.5 1.5 0 0 1 1.1-2.5H18a3 3 0 0 0 3-3c0-5.1-4-9.2-9-9.2Z" /><path d="M7.5 12h.01M10 7.5h.01M15 7.5h.01M17 12h.01" /></>,
    image: <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="8.5" cy="9" r="1.5" /><path d="m21 15-5-5L5 20" /></>,
    sofa: <><path d="M4 12V8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4" /><path d="M3 11a2 2 0 0 1 2 2v4h14v-4a2 2 0 0 1 4 0v5H3v-5a2 2 0 0 1 0-2Z" /><path d="M6 17v3m12-3v3" /></>,
    lamp: <><path d="m9 18 3-6 3 6M5 18h14M12 12V4m-3 0h6" /><path d="M8 4h8l2 5H6l2-5Z" /></>,
    chair: <><path d="M7 11V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v6" /><path d="M5 11h14v5H5zM7 16v5m10-5v5" /></>,
    rug: <><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M8 8h8v8H8zM4 9H2m2 6H2m20-6h-2m2 6h-2M9 4V2m6 2V2m-6 20v-2m6 2v-2" /></>,
    pin: <><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" /><circle cx="12" cy="10" r="2.5" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    whatsapp: <><path d="M20.5 11.5a8.4 8.4 0 0 1-12.4 7.4L3 20l1.2-4.9a8.4 8.4 0 1 1 16.3-3.6Z" /><path d="M8 8.5c.4 2.4 2.1 4.1 4.5 4.8l1.2-1.2 2 .8-.2 1.6c-3.4.7-7.5-2.8-7.9-6.2L9 7.5l.8 1.8L8 10" /></>,
    phone: <path d="M21 16.5v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 3.5 6.2 2 2 0 0 1 5.5 4h3a2 2 0 0 1 2 1.7l.4 2.3a2 2 0 0 1-.6 1.7L8.8 11a16 16 0 0 0 4.2 4.2l1.3-1.5a2 2 0 0 1 1.7-.6l2.3.4a2 2 0 0 1 1.7 2Z" />,
    mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></>,
    location: <><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" /><circle cx="12" cy="10" r="2.5" /></>,
    menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
    close: <><path d="m6 6 12 12M18 6 6 18" /></>,
    bed: <><path d="M3 18V6m18 12v-6a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v6" /><path d="M3 14h18M6 18v2m12-2v2M8 10V7h5v5" /></>
  };
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name] || paths.sparkle}
    </svg>
  );
}

function Brand() {
  return (
    <a className="brand" href="#home" aria-label="النواة، الرئيسية">
      <span className="brand-mark"><img src="/assets/nawat-logo.png" alt="" /></span>
      <span className="brand-copy"><strong>النواة</strong><span>AL-NAWAA</span></span>
    </a>
  );
}

function Header() {
  const [menuOpen, setMenuOpen] = useState(false);
  const links = [
    ['الرئيسية', '#home'],
    ['كيف يعمل', '#how-it-works'],
    ['الأسعار', '#pricing'],
    ['الأسئلة الشائعة', '#faq'],
    ['تواصل معنا', '#contact']
  ];
  return (
    <header className="site-header">
      <div className="header-inner">
        <Brand />
        <nav className={`nav-links${menuOpen ? ' is-open' : ''}`} aria-label="التنقل الرئيسي">
          {links.map(([label, href]) => <a key={href} href={href} onClick={() => setMenuOpen(false)}>{label}</a>)}
        </nav>
        <a className="header-cta" href="simulator.html">ابدأ التصميم <Icon name="arrow" /></a>
        <button className="menu-toggle" type="button" aria-label={menuOpen ? 'إغلاق القائمة' : 'فتح القائمة'} aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
          <Icon name={menuOpen ? 'close' : 'menu'} />
        </button>
      </div>
    </header>
  );
}

function Hero() {
  return (
    <section className="hero" id="home">
      <div className="page-shell hero-grid">
        <div className="hero-copy reveal">
          <span className="eyebrow">مساحتك، برؤيتك</span>
          <h1 className="hero-title">صمم غرفتك بأثاث حقيقي باستخدام <em>الذكاء الاصطناعي</em></h1>
          <p className="hero-description">شاهد كيف تبدو اختياراتك داخل غرفتك قبل الشراء. أفكار تصميم قريبة من واقعك، وتفاصيل تساعدك على اتخاذ القرار بثقة.</p>
          <div className="hero-actions">
            <a className="button-primary" href="simulator.html">جربه الآن <Icon name="arrow" /></a>
            <a className="button-secondary" href="#how-it-works">اكتشف كيف يعمل <Icon name="chevron" /></a>
          </div>
          <div className="hero-proof">
            <span><i className="proof-dot" /> تصوّر مخصص لغرفتك</span>
            <span><i className="proof-dot" /> تقدير أولي للتكلفة</span>
          </div>
        </div>
        <div className="hero-visual reveal delay-1">
          <div className="floating-note">
            <span className="floating-note-icon"><Icon name="sparkle" /></span>
            <span><strong>من الصورة إلى الفكرة</strong><span>تصوّر يلائم مساحتك</span></span>
          </div>
          <div className="hero-image-frame">
            <img className="hero-image" src={roomImage} alt="غرفة معيشة عصرية بألوان محايدة وأثاث مريح" fetchPriority="high" />
            <div className="hero-image-note">
              <span><strong>تخيّل المساحة بطريقتك</strong><span>أثاث، خامات، وإضاءة في تصور واحد</span></span>
              <span className="image-chip"><Icon name="sparkle" /> تصميم بالذكاء الاصطناعي</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function Steps() {
  const steps = [
    { number: '01', icon: 'upload', title: 'ارفع صورة غرفتك', copy: 'ابدأ بصورة واضحة للمكان الذي تريد تجديده، من الزاوية التي تُظهر المساحة.' },
    { number: '02', icon: 'palette', title: 'اختر النمط والقطع', copy: 'حدد الأجواء والخامات والإضاءة التي تناسب ذوقك واحتياجاتك.' },
    { number: '03', icon: 'image', title: 'استعرض النتيجة والتكلفة', copy: 'شاهد تصورًا بصريًا وتعرّف على قطع مقترحة ونطاقات سعرية أولية.' }
  ];
  return (
    <section className="page-shell section-space" id="how-it-works">
      <div className="section-head reveal">
        <span className="eyebrow">خطوات بسيطة، بداية أوضح</span>
        <h2 className="section-title">من صورة غرفتك إلى تصور تحبه</h2>
        <p className="section-copy">النواة تساعدك على استكشاف أفكار الأثاث والديكور داخل مساحتك، قبل أن تختار ما يناسب بيتك وميزانيتك.</p>
      </div>
      <div className="intro-band reveal">
        <div className="intro-inner">
          <p>تخيّل القطع في غرفتك الحقيقية، وقارن الأنماط والخامات من دون أن تبدأ بشراء الأثاث أو تغيير المكان.</p>
          <span className="intro-tag"><Icon name="check" /> ابدأ بفكرتك، ثم قرر براحتك</span>
        </div>
      </div>
      <div className="steps-section">
        <div className="steps-grid">
          {steps.map((step, index) => (
            <article key={step.number} className={`step-card reveal delay-${index + 1}`}>
              <div className="step-topline"><span className="step-number">STEP {step.number}</span><span className="step-icon"><Icon name={step.icon} /></span></div>
              <h3>{step.title}</h3><p>{step.copy}</p>
              {index < steps.length - 1 && <span className="step-arrow"><Icon name="chevron" /></span>}
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

function RoomHotspots() {
  const [activeItem, setActiveItem] = useState(1);
  return (
    <section className="page-shell section-space showcase-section" id="pricing">
      <div className="section-head reveal">
        <span className="eyebrow">التفاصيل تصنع الفرق</span>
        <h2 className="section-title">كيف تشتري ما تراه؟</h2>
        <p className="section-copy">اختر أي علامة في الغرفة لتتعرف على قطعة مقترحة وفئتها ونطاق سعرها التقديري.</p>
      </div>
      <div className="showcase-grid">
        <div className="showcase-frame reveal" role="group" aria-label="غرفة معيشة وعناصر قابلة للاستكشاف">
          <img src={roomImage} alt="تصور غرفة معيشة مع كنبة وطاولة وإضاءة وسجادة" loading="lazy" />
          {roomItems.map((item) => (
            <button key={item.id} className={`hotspot-pin ${item.pinClass}${activeItem === item.id ? ' is-active' : ''}`} type="button" aria-label={`العنصر ${item.id}: ${item.name}`} aria-pressed={activeItem === item.id} onClick={() => setActiveItem(item.id)}>{item.id}</button>
          ))}
          <span className="showcase-label"><Icon name="pin" /> اضغط على العلامات لاستكشاف القطع</span>
        </div>
        <aside className="item-panel reveal delay-1">
          <div className="item-panel-heading"><span>تفاصيل التصور</span><h3>قطع تكمل المساحة</h3></div>
          <div className="item-list">
            {roomItems.map((item) => (
              <button key={item.id} className={`item-row${activeItem === item.id ? ' is-active' : ''}`} type="button" aria-pressed={activeItem === item.id} onMouseEnter={() => setActiveItem(item.id)} onFocus={() => setActiveItem(item.id)} onClick={() => setActiveItem(item.id)}>
                <span className="item-row-number">{item.id}</span>
                <span><span className="item-name">{item.name}</span><span className="item-category">{item.category}</span></span>
                <span className="item-price">{item.price}</span>
              </button>
            ))}
          </div>
          <p className="price-note"><strong>الأسعار تقديرية أولية بالدولار.</strong> تختلف حسب المقاس والخامة والتوفر وتكاليف التوصيل والتركيب.</p>
          <a className="showcase-cta" href="simulator.html">صمّم غرفتك وشاهد تقديرك</a>
        </aside>
      </div>
    </section>
  );
}

function Partners() {
  const categories = [
    ['sofa', 'الأثاث المنزلي'],
    ['lamp', 'الإضاءة والإنارة'],
    ['rug', 'الأقمشة والسجاد'],
    ['chair', 'الخامات والتشطيبات']
  ];
  return (
    <section className="page-shell partner-section">
      <div className="partner-banner reveal">
        <div className="partner-content">
          <span className="eyebrow">من الفكرة إلى بيتك</span>
          <h2>خيارات أجمل، بتنفيذ أقرب إليك</h2>
          <p>استكشف فئات الأثاث والخامات، ثم تواصل معنا لمساعدتك في معرفة الخيارات المتاحة لدى الموردين المحليين في حماة.</p>
        </div>
        <div className="partner-categories">
          {categories.map(([icon, label]) => <div className="partner-category" key={label}><Icon name={icon} /><span>{label}</span></div>)}
        </div>
      </div>
    </section>
  );
}

function FAQ() {
  return (
    <section className="faq-section" id="faq">
      <div className="page-shell faq-layout">
        <div className="faq-intro reveal">
          <span className="eyebrow">إجابات واضحة</span>
          <h2 className="section-title">أسئلة شائعة</h2>
          <p>إليك أهم ما تحتاج معرفته قبل أن تبدأ بتصميم مساحتك.</p>
        </div>
        <div className="faq-list reveal delay-1">
          {faqs.map((faq, index) => (
            <details className="faq-item" key={faq.question} open={index === 0}>
              <summary>{faq.question}<span className="faq-plus">+</span></summary>
              <div className="faq-answer">{faq.answer}</div>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

function Contact() {
  function handleSubmit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const message = [
      'مرحبًا النواة، أود الاستفسار عن تصميم داخلي.',
      `الاسم: ${form.get('name')}`,
      `البريد الإلكتروني: ${form.get('email')}`,
      `رقم الهاتف: ${form.get('phone') || 'غير محدد'}`,
      `الرسالة: ${form.get('message')}`
    ].join('\n');
    window.open(`https://wa.me/${SUPPORT_PHONE}?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer');
  }
  return (
    <section className="page-shell contact-section" id="contact">
      <div className="contact-grid">
        <div className="contact-info reveal">
          <span className="eyebrow">يسعدنا أن نسمع منك</span>
          <h2 className="section-title">خلّينا نبدأ من فكرتك</h2>
          <p>أرسل تفاصيل طلبك، وسنساعدك على استكشاف التصور والخيارات المناسبة لمساحتك.</p>
          <div className="contact-links">
            <a className="contact-link" href={`https://wa.me/${SUPPORT_PHONE}`} target="_blank" rel="noreferrer"><span className="contact-icon"><Icon name="whatsapp" /></span><span dir="ltr">{SUPPORT_DISPLAY_PHONE} · واتساب</span></a>
            <a className="contact-link" href="tel:0981994712"><span className="contact-icon"><Icon name="phone" /></span><span dir="ltr">{SUPPORT_DISPLAY_PHONE}</span></a>
            <a className="contact-link" href="https://www.instagram.com/al_nawaa2/" target="_blank" rel="noreferrer"><span className="contact-icon"><span aria-hidden="true">◎</span></span><span dir="ltr">@al_nawaa2</span></a>
            <span className="contact-link"><span className="contact-icon"><Icon name="location" /></span><span>حماة، سوريا</span></span>
          </div>
        </div>
        <form className="contact-form reveal delay-1" onSubmit={handleSubmit}>
          <div className="form-field"><label htmlFor="contact-name">الاسم</label><input id="contact-name" name="name" autoComplete="name" required placeholder="الاسم الكامل" /></div>
          <div className="form-field"><label htmlFor="contact-email">البريد الإلكتروني</label><input id="contact-email" name="email" type="email" autoComplete="email" required placeholder="name@example.com" dir="ltr" /></div>
          <div className="form-field full"><label htmlFor="contact-phone">رقم الهاتف <span>(اختياري)</span></label><input id="contact-phone" name="phone" type="tel" autoComplete="tel" placeholder="09xxxxxxxx" dir="ltr" /></div>
          <div className="form-field full"><label htmlFor="contact-message">الرسالة</label><textarea id="contact-message" name="message" required placeholder="أخبرنا قليلًا عن غرفتك وفكرتك..." /></div>
          <button className="button-primary" type="submit">أرسل عبر واتساب <Icon name="arrow" /></button>
          <p className="form-hint">سيُفتح واتساب مع ملخص رسالتك لإرسالها مباشرة.</p>
        </form>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="site-footer">
      <div className="page-shell footer-inner">
        <Brand />
        <p>© {new Date().getFullYear()} النواة — تخيّل بيتك، قبل أن تبدأ.</p>
        <nav className="footer-links" aria-label="روابط إضافية"><a href="simulator.html">المحاكي</a><a href="how-it-works.html">آلية العمل</a><a href="repository.html">عن المشروع</a></nav>
      </div>
    </footer>
  );
}

function App() {
  useEffect(() => {
    const targets = document.querySelectorAll('.reveal');
    if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      targets.forEach((element) => element.classList.add('is-visible'));
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -35px 0px' });
    targets.forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, []);

  return <><Header /><main><Hero /><Steps /><RoomHotspots /><Partners /><FAQ /><Contact /></main><Footer /></>;
}

ReactDOM.createRoot(document.getElementById('root')).render(<App />);
