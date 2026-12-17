import {
  TwinGroupStore,
  summarizeBdeBrief,
  buildGroupTurnPrompt,
  stripSpeakerPrefix,
  buildModeratorMessages,
  parseModeratorPick,
  createGroupRunner,
  buildGroupSummaryMessages,
} from './group.js'
import {
  PersonaDesktopPool,
  GroupSharedBus,
  runDesktopCollabTurn,
  buildManagerPlanMessages,
  parseManagerPlan,
  buildManagerSynthesisMessages,
} from './desktop-collab.js'
import { detectLanguage } from './translator.js'
import { extractStyleSection } from './composer.js'
import { streamPureText } from './calibrator.js'
import { randomUUID } from 'node:crypto'

export function createGroupService({
  root,
  storage,
  readAnchorsSafe,
  resolvePersonaLanguage,
  registry,
  makeTimeoutSignal,
  runOnDemandRecall,
  lookupWebReferences,
  generateTwinReply,
  llm,
  getModelOrThrow,
  logger,
  signal,
}) {
  // ---- Twin group chat ----------------------------------------------------
  // Group turns read each member's BDES + episodic memory exactly like 1v1 chat, but the
  // group transcript is passed in-prompt only and never written into the twin's own chat history.
  const groupStore = new TwinGroupStore(root)
  const desktopPool = new PersonaDesktopPool(root)
  const sharedBuses = new Map()
  function getGroupSharedBus(groupId) {
    let bus = sharedBuses.get(groupId)
    if (!bus) {
      bus = new GroupSharedBus(root, groupId)
      sharedBuses.set(groupId, bus)
    }
    return bus
  }

  function listGroupMembers(ids = []) {
    const out = []
    for (const id of ids) {
      const entry = storage.getTwinEntry(id)
      if (!entry) continue
      try {
        const meta = storage.readPersonaMeta(entry.dir)
        let brief = ''
        try {
          brief = summarizeBdeBrief(storage.readBde(id))
        } catch {}
        out.push({ id, displayName: meta.displayName || id, brief })
      } catch {
        // Skip twins whose persona.json is broken; the group stays usable.
      }
    }
    return out
  }

  async function speakInGroup({
    memberId,
    group,
    members,
    transcript,
    latestUserText,
    phase,
    round,
    totalRounds,
    target,
    sharedWebCache = null,
    abortSignal,
  }) {
    const entry = storage.getTwinEntry(memberId)
    if (!entry) throw new Error(`未找到数字孪生：${memberId}`)
    const meta = storage.readPersonaMeta(entry.dir)
    const bde = storage.readBde(memberId)
    const cards = storage.readEpisodicCards(memberId)
    const voiceAnchors = readAnchorsSafe(memberId)
    const personaLanguage = resolvePersonaLanguage(meta, bde, cards)
    const useRag = meta.ragEnabled !== false
    const composer = registry.getComposer(meta.composer)
    if (!composer) throw new Error('未注册 Prompt 组装插件')
    const stepSignal = makeTimeoutSignal(150000, abortSignal)

    const recallQuery = [latestUserText, group.topic].filter(Boolean).join(' ')
    const recallOut = await runOnDemandRecall({
      twinId: memberId,
      query: recallQuery,
      rawQuery: latestUserText,
      history: [],
      recallLimit: 2,
      ragEnabled: useRag,
      rewriteMode: 'off',
      personaLanguage,
      target,
      abortSignal: stepSignal,
      cards,
      meta,
    })

    const groupPrompt = buildGroupTurnPrompt({
      lang: personaLanguage === 'zh' ? 'zh' : 'en',
      nativeLanguageLabel: personaLanguage === 'en' ? 'English' : personaLanguage,
      groupName: group.name,
      topic: group.topic,
      memberNames: members.map((m) => m.displayName),
      transcript,
      selfId: memberId,
      selfName: meta.displayName,
      phase,
      round,
      totalRounds,
    })

    const webEnabled = Boolean(meta.webSearchEnabled)
    const isMedical = Boolean(meta.medicalSearchEnabled)
    let webLookup
    if (webEnabled && sharedWebCache && recallOut.recallDecision?.triggerReason !== 'skip-chitchat') {
      const cacheKey = isMedical ? `medical:${latestUserText}` : `web:${recallQuery}`
      if (!sharedWebCache.has(cacheKey)) {
        sharedWebCache.set(
          cacheKey,
          lookupWebReferences({
            question: latestUserText,
            query: recallQuery,
            enabled: true,
            medical: isMedical,
            recallDecision: recallOut.recallDecision,
            target,
            abortSignal,
          }),
        )
      }
      webLookup = await sharedWebCache.get(cacheKey)
    } else {
      webLookup = await lookupWebReferences({
        question: latestUserText,
        query: recallQuery,
        enabled: webEnabled,
        medical: isMedical,
        recallDecision: recallOut.recallDecision,
        target,
        abortSignal,
      })
    }
    stepSignal.throwIfAborted()
    const webReferences = webLookup.results

    const generated = await generateTwinReply({
      twinId: memberId,
      meta,
      composer,
      bde,
      voiceAnchors,
      recalled: recallOut.recalled,
      webReferences,
      medicalSearchStatus: webLookup.status,
      recallMeta: recallOut.recallDecision,
      ragEnabled: useRag,
      personaLanguage,
      history: [],
      userMessage: groupPrompt,
      target,
      useTwoStep: Boolean(meta.twoStepGeneration),
      sessionPrefix: 'twin-group',
      abortSignal: stepSignal,
    })
    const original = stripSpeakerPrefix(generated.reply, meta.displayName)

    const translator = registry.getTranslator(meta.translator)
    const userLanguage = detectLanguage(latestUserText)
    const actualReplyLanguage = detectLanguage(original)
    const useTranslate = Boolean(
      translator &&
      meta.autoTranslate !== false &&
      personaLanguage &&
      userLanguage &&
      personaLanguage !== userLanguage &&
      actualReplyLanguage !== userLanguage,
    )
    const text = useTranslate
      ? await translator.translate({
          llm,
          provider: target.provider,
          model: target.model,
          text: original,
          from: personaLanguage,
          to: userLanguage,
          speakerName: meta.displayName,
          styleRules: extractStyleSection(bde),
          signal: makeTimeoutSignal(60000, abortSignal),
        })
      : original

    return {
      text,
      ...(useTranslate ? { original } : {}),
      ...(webReferences.length
        ? { webSources: webReferences.map((r) => ({ title: r.title, url: r.url })) }
        : {}),
      ...(webLookup.status && webLookup.status !== 'skipped'
        ? { medicalSearchStatus: webLookup.status }
        : {}),
      recalled: recallOut.recalled.map((c) => ({
        id: c.id,
        event: c.event || '',
        eventDate: c.eventDate || '',
        topic: c.topic || '',
      })),
    }
  }

  async function moderateGroup({ group, members, transcript, latestUserText, max, target, abortSignal }) {
    const text = await streamPureText(llm, {
      provider: target.provider,
      model: target.model,
      sessionId: `twin-group-moderator-${group.id}-${randomUUID()}`,
      messages: buildModeratorMessages({
        groupName: group.name,
        topic: group.topic,
        members,
        transcript,
        latestUserText,
        maxResponders: max,
      }),
      maxTokens: 1024,
      signal: makeTimeoutSignal(45000, abortSignal),
    })
    return parseModeratorPick(text, members, max)
  }

  async function runGroupCollab({ group, members, text, target, run }) {
    const sharedBus = getGroupSharedBus(group.id)
    return runDesktopCollabTurn({
      group,
      members,
      userTask: text,
      store: groupStore,
      desktopPool,
      sharedBus,
      run,
      target,
      options: {
        maxRounds: Math.max(1, Math.min(5, Number(group.settings?.rounds) || 3)),
      },
      planRound: async ({
        group: g,
        members: m,
        userTask,
        round,
        maxRounds,
        history,
        sharedArtifacts,
        remainingStepBudget,
        target: t,
        abortSignal,
      }) => {
        const raw = await streamPureText(llm, {
          provider: t.provider,
          model: t.model,
          sessionId: `twin-group-manager-${g.id}-r${round}-${randomUUID()}`,
          messages: buildManagerPlanMessages({
            groupName: g.name,
            topic: g.topic,
            members: m,
            userTask,
            round,
            maxRounds,
            history,
            sharedArtifacts,
            remainingStepBudget,
          }),
          maxTokens: 1536,
          signal: makeTimeoutSignal(60000, abortSignal),
        })
        return parseManagerPlan(raw, m, { round, maxTasks: Math.min(5, m.length), userTask })
      },
      executeWorker: async ({ memberId, prompt, target: t, abortSignal }) => {
        const entry = storage.getTwinEntry(memberId)
        if (!entry) throw new Error(`未找到数字孪生：${memberId}`)
        const meta = storage.readPersonaMeta(entry.dir)
        const bde = storage.readBde(memberId)
        const cards = storage.readEpisodicCards(memberId)
        const voiceAnchors = readAnchorsSafe(memberId)
        const personaLanguage = resolvePersonaLanguage(meta, bde, cards)
        const composer = registry.getComposer(meta.composer)
        if (!composer) throw new Error('未注册 Prompt 组装插件')
        const stepSignal = makeTimeoutSignal(120000, abortSignal)
        const generated = await generateTwinReply({
          twinId: memberId,
          meta,
          composer,
          bde,
          voiceAnchors,
          recalled: [],
          webReferences: [],
          medicalSearchStatus: '',
          recallMeta: null,
          ragEnabled: false,
          personaLanguage,
          history: [],
          userMessage: prompt,
          target: t,
          useTwoStep: false,
          sessionPrefix: 'twin-desktop-worker',
          abortSignal: stepSignal,
        })
        return generated.reply
      },
      synthesizeFinal: async ({
        group: g,
        userTask,
        history,
        sharedArtifacts,
        budgetExhausted,
        target: t,
        abortSignal,
      }) => {
        return streamPureText(llm, {
          provider: t.provider,
          model: t.model,
          sessionId: `twin-group-synth-${g.id}-${randomUUID()}`,
          messages: buildManagerSynthesisMessages({
            groupName: g.name,
            topic: g.topic,
            userTask,
            history,
            sharedArtifacts,
            budgetExhausted,
          }),
          maxTokens: 2048,
          signal: makeTimeoutSignal(90000, abortSignal),
        })
      },
    })
  }

  const groupRunner = createGroupRunner({
    store: groupStore,
    listMembers: listGroupMembers,
    speak: speakInGroup,
    moderate: moderateGroup,
    runCollab: runGroupCollab,
    resolveTarget: getModelOrThrow,
    logger,
    signal,
  })

  function validateMemberIds(members) {
    if (!Array.isArray(members)) return undefined
    const missing = members.filter((id) => !storage.getTwinEntry(String(id ?? '').trim()))
    if (missing.length) throw new Error(`这些人格还没挂载：${missing.join('、')}`)
    return members
  }

  const groups = {
    list() {
      return {
        groups: groupStore.list().map((g) => ({ ...g, run: groupRunner.status(g.id) })),
        twins: storage.listTwins().map((t) => ({ id: t.id, displayName: t.displayName, valid: t.valid })),
      }
    },
    create(body = {}) {
      const members = validateMemberIds(body.members) || []
      return groupStore.create({ name: body.name, topic: body.topic, members, settings: body.settings })
    },
    update(body = {}) {
      validateMemberIds(body.members)
      return groupStore.update(body.id, body)
    },
    remove(id) {
      groupRunner.remove(id)
      const bus = sharedBuses.get(id)
      if (bus) {
        try {
          bus.clear()
        } catch {}
        sharedBuses.delete(id)
      }
      return { removed: groupStore.remove(id) }
    },
    detail(id) {
      const group = groupStore.require(id)
      const sharedBus = getGroupSharedBus(group.id)
      return {
        group,
        members: listGroupMembers(group.members),
        run: groupRunner.status(group.id),
        collab: {
          independentDesktop: Boolean(group.settings?.independentDesktop),
          sharedArtifacts: sharedBus.listArtifacts(),
          personaDesktops: group.members.map((memberId) =>
            desktopPool.status(memberId, { groupId: group.id }),
          ),
        },
      }
    },
    collab(id) {
      const group = groupStore.require(id)
      const sharedBus = getGroupSharedBus(group.id)
      return {
        groupId: group.id,
        independentDesktop: Boolean(group.settings?.independentDesktop),
        sharedArtifacts: sharedBus.listArtifacts(),
        personaDesktops: group.members.map((memberId) => desktopPool.status(memberId, { groupId: group.id })),
      }
    },
    seedSharedFile({ id, path: filePath, content, region, observation } = {}) {
      const group = groupStore.require(id)
      const sharedBus = getGroupSharedBus(group.id)
      const artifact = sharedBus.seedArtifact(filePath, content, { region, observation })
      return { artifact, sharedArtifacts: sharedBus.listArtifacts() }
    },
    send(body = {}) {
      return groupRunner.send({
        groupId: body.id,
        message: body.message,
        provider: body.provider,
        model: body.model,
      })
    },
    cancel(id) {
      return groupRunner.cancel(id)
    },
    clear(id) {
      if (groupRunner.status(id)?.status === 'running') throw new Error('群里还有人在回复，先停止再清空')
      const group = groupStore.require(id)
      groupStore.clearMessages(id)
      getGroupSharedBus(id).clear()
      for (const memberId of group.members || []) {
        try {
          desktopPool.clearWorkspace(memberId, { groupId: group.id })
        } catch {}
      }
      return { cleared: true }
    },
    async summarize(body = {}) {
      const id = String(body.id ?? '').trim()
      if (groupRunner.status(id)?.status === 'running')
        throw new Error('群里还有人在回复，请等本轮结束后再生成纪要')
      const group = groupStore.require(id)
      const twinMsgs = (group.messages || []).filter(
        (m) => m.role === 'twin' && !m.error && String(m.text ?? '').trim(),
      )
      if (!twinMsgs.length) throw new Error('群里还没有专家发言，先聊一轮再生成讨论纪要')
      const target = getModelOrThrow({ provider: body.provider, model: body.model })
      const members = listGroupMembers(group.members)
      const summaryText = await streamPureText(llm, {
        provider: target.provider,
        model: target.model,
        sessionId: `twin-group-summary-${group.id}-${randomUUID()}`,
        messages: buildGroupSummaryMessages({
          groupName: group.name,
          topic: group.topic,
          members,
          transcript: group.messages,
        }),
        maxTokens: 2048,
        signal: makeTimeoutSignal(90000),
      })
      const text = String(summaryText ?? '').trim()
      if (!text) throw new Error('讨论纪要生成为空，请重试')
      const message = groupStore.appendMessage(group.id, {
        role: 'system',
        kind: 'summary',
        speakerName: '讨论纪要',
        text,
      })
      return { message, group: groupStore.require(group.id) }
    },
    waitIdle: (id) => groupRunner.waitIdle(id),
  }

  return { groups, desktopPool }
}
