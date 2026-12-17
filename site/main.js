;(() => {
  const titles = ['群体智能 · Windows 独立版', 'Collective Intelligence for Windows']
  const shots = [
    [
      'group',
      '群聊讨论',
      'Group chat',
      '三位成员先独立表态，再一起讨论周五的发布计划。',
      'Three people weigh in independently before discussing Friday’s release.',
    ],
    [
      'chat',
      '单人对话',
      'Private chat',
      '追问小舟如何用半天做完试用，右侧可单独授权私聊工作区。',
      'Ask Zhou how to run a trial in half a day. Manage private workspace access on the right.',
    ],
    [
      'persona',
      '创建角色',
      'New persona',
      '试用小舟的示例人设，或写下自己的判断习惯。',
      'Try Zhou’s sample persona or describe your own decision rules.',
    ],
    [
      'create',
      '组建群聊',
      'Group setup',
      '选择成员、填写议题，决定是否让每个人先独立表态。',
      'Pick members, set a topic and choose whether everyone should answer independently.',
    ],
  ]
  const roles = [
    [
      '小舟 · 用户研究',
      'Zhou · Research',
      '先请五位老用户试一下，别发操作说明。看他们能不能自己找到导入入口，卡住时先记下原话。',
      'Ask five returning users to try it without instructions. Can they find the import button? Write down what they say when they get stuck.',
      '她想知道用户能否自己完成第一次导入。',
      'She wants to see if people can import on their own.',
    ],
    [
      '林川 · 工程',
      'Lin · Engineering',
      '我会留两个小时做升级和回滚演练。只要有一次恢复不了旧数据，就先暂停推送。',
      'I’d set aside two hours to rehearse upgrades and rollbacks. If we fail to restore old data even once, pause the rollout.',
      '他把能否恢复旧数据作为发布条件。',
      'He needs proof that old data can be restored.',
    ],
    [
      '阿禾 · 运营',
      'Ahe · Operations',
      '周五可以照常发邀请，先开放预约。等试用反馈和回滚结果都回来，再分批开通。',
      'Send the invitations on Friday and start a waitlist. Grant access in batches after the trial and rollback checks.',
      '她把发邀请和开放使用分成了两步。',
      'She separates sending invitations from granting access.',
    ],
  ]
  const notes = {
    zh: {
      bde: '## 背景\n小舟，产品研究员。\n\n## 决策习惯\n先观察真实操作，再做一次低成本验证。\n\n## 评估标准\n不把口头兴趣当作真实需求。\n\n## 表达方式\n用短句追问具体步骤。',
      episodic:
        '---\neventDate: 2026-05-15\ntopic: 导入试用\n---\n\n### 原话依据\n上次大家都说会用，真上手时，五个人里有三个没找到导入按钮。',
    },
    en: {
      bde: '## Background\nZhou, product researcher.\n\n## Decisions\nObserve real use, then run a small test.\n\n## Criteria\nInterest alone is not demand.\n\n## Voice\nAsk short questions about specific steps.',
      episodic:
        '---\neventDate: 2026-05-15\ntopic: Import trial\n---\n\n### Evidence\nEveryone said they would use it, but three out of five people missed the import button.',
    },
  }
  const id = (key) => document.getElementById(key)
  let language = 'zh',
    shot = 'group',
    role = 0,
    file = 'bde'
  const all = (selector) => document.querySelectorAll(selector)
  function toggle(selector, key, active) {
    all(selector).forEach((button) => {
      const on = button.dataset[key] === String(active)
      button.classList.toggle('is-active', on)
      button.setAttribute(
        button.getAttribute('role') === 'tab' ? 'aria-selected' : 'aria-pressed',
        String(on),
      )
    })
  }
  function paint() {
    const en = Number(language === 'en')
    const image = shots.find((item) => item[0] === shot)
    const src = './media/screenshots/desktop-' + shot + '.png'
    id('product-shot').src = src
    id('original').href = id('preview').href = src
    id('product-shot').alt = id('shot-caption').textContent = image[3 + en]
    id('answer').textContent = roles[role][2 + en]
    id('source').textContent = roles[role][4 + en]
    id('mem-content').textContent = notes[language][file]
    toggle('[data-shot]', 'shot', shot)
    toggle('[data-role]', 'role', role)
    toggle('[data-file]', 'file', file)
  }
  function setLang(value) {
    language = value === 'en' ? 'en' : 'zh'
    document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN'
    document.title = titles[Number(language === 'en')]
    all('[data-en]').forEach((node) => {
      node.dataset.zh ??= node.textContent
      node.textContent = node.dataset[language]
    })
    toggle('[data-lang]', 'lang', language)
    try {
      localStorage.setItem('dsh-site-lang', language)
    } catch {}
    paint()
  }
  all('[data-shot]').forEach(
    (b) =>
      (b.onclick = () => {
        shot = b.dataset.shot
        paint()
      }),
  )
  all('[data-role]').forEach(
    (b) =>
      (b.onclick = () => {
        role = Number(b.dataset.role)
        paint()
      }),
  )
  all('[data-file]').forEach(
    (b) =>
      (b.onclick = () => {
        file = b.dataset.file
        paint()
      }),
  )
  all('[data-lang]').forEach((b) => (b.onclick = () => setLang(b.dataset.lang)))
  id('copy-build').onclick = async () => {
    const label = id('copy-build').firstElementChild
    try {
      await navigator.clipboard.writeText(document.querySelector('.build-code code').textContent)
      label.textContent = language === 'en' ? 'Copied' : '已复制'
    } catch {
      label.textContent = language === 'en' ? 'Select the commands above' : '请手动选择命令'
    }
    setTimeout(() => (label.textContent = label.dataset[language]), 1600)
  }
  let saved
  try {
    saved = localStorage.getItem('dsh-site-lang')
  } catch {}
  setLang(new URLSearchParams(location.search).get('lang') || saved)
  const film = document.getElementById('film')
  const cover = document.getElementById('cover')
  const chapters = document.querySelector('.chapters')
  const jumps = [...chapters.querySelectorAll('button[data-seconds]')]
  chapters.hidden = false
  film.hidden = true
  cover.hidden = false
  function playFilm(event) {
    event.preventDefault()
    cover.hidden = true
    film.hidden = false
    const offset = event.currentTarget.dataset.seconds
    if (offset !== undefined) film.currentTime = Number(offset)
    film.scrollIntoView({
      block: 'center',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    })
    film.focus({ preventScroll: true })
    film.play().catch(() => {
      film.controls = true
    })
  }
  cover.addEventListener('click', playFilm)
  document.getElementById('play-film').addEventListener('click', playFilm)
  jumps.forEach((button) => button.addEventListener('click', playFilm))
  film.addEventListener('timeupdate', () => {
    const active = jumps.filter((button) => film.currentTime >= Number(button.dataset.seconds)).pop()
    jumps.forEach((button) => {
      if (button === active && !film.ended) button.setAttribute('aria-current', 'time')
      else button.removeAttribute('aria-current')
    })
  })
})()
