
(() => {
  const core = () => window.__TAURI__ && window.__TAURI__.core;
  const call = (method, args) => core().invoke('bridge', { method, args });

  const log = (level, message) => {
    try { void Promise.resolve(core().invoke('jslog', { level, message: String(message).slice(0, 400) })).catch(() => {}); } catch {}
  };
  window.addEventListener('error', (e) => log('error', e.message + ' @ ' + e.filename + ':' + e.lineno));
  window.addEventListener('unhandledrejection', (e) => log('reject', (e.reason && e.reason.message) || e.reason));

  document.addEventListener('contextmenu', (e) => {
    const el = e.target;
    const editable = el && el.closest && el.closest('input, textarea, [contenteditable=\"true\"]');
    // Where a part of the app lets its text be copied, text selected there gets the menu with Copy.
    const copyable = el && el.closest && el.closest('[data-copy-menu]');
    const sel = copyable && window.getSelection();
    const selected = sel && !sel.isCollapsed && copyable.contains(sel.anchorNode) && String(sel).trim();
    if (!editable && !selected) e.preventDefault();
  });

  let clip = { text: '', hasImage: false, imagePath: '' };
  let clipPending = false;
  const refreshClip = () => {
    if (clipPending) return;
    clipPending = true;
    call('clipboardSnapshot', [])
      .then((s) => { if (s) clip = s; })
      .catch(() => {})
      .finally(() => { clipPending = false; });
  };
  window.addEventListener('keydown', (e) => { if (e.ctrlKey || e.metaKey) refreshClip(); }, true);
  window.addEventListener('focus', refreshClip);

  const MENU_KEYS = [
    { ctrl: true, shift: true, key: 'n', action: 'new-project' },
    { ctrl: true, shift: false, key: 'o', action: 'open-project' },
    { ctrl: true, shift: false, key: 'e', action: 'toggle-explorer' },
    { ctrl: false, shift: false, key: 'MediaPlayPause', action: 'media-play-pause' },
    { ctrl: false, shift: false, key: 'MediaTrackNext', action: 'media-next' },
    { ctrl: false, shift: false, key: 'MediaTrackPrevious', action: 'media-prev' },
  ];
  window.addEventListener('keydown', (e) => {
    for (const m of MENU_KEYS) {
      const key = m.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (key !== m.key || !!e.ctrlKey !== m.ctrl || !!e.shiftKey !== m.shift || e.altKey) continue;
      e.preventDefault();
      const set = listeners.get('menu:action');
      if (!set) return;
      for (const cb of Array.from(set)) {
        try { cb(m.action, undefined); } catch (err) { log('menu', String(err)); }
      }
      return;
    }
  }, true);

  const params = () => new URLSearchParams(window.location.search);

  const nativeFilePaths = new WeakMap();
  const nativeFileRequests = new Map();
  let nativeFileSequence = 0;
  const nativeFileHost = window.chrome?.webview;
  const resolveNativeFiles = (input) => {
    const files = Array.from(input || []);
    if (!files.length) return Promise.resolve([]);
    if (files.length > 256 || files.some(file => !(file instanceof File))) return Promise.reject(new Error('Drop at most 256 local files at a time.'));
    if (files.every(file => nativeFilePaths.has(file))) return Promise.resolve(files.map(file => nativeFilePaths.get(file)));
    if (!nativeFileHost?.postMessageWithAdditionalObjects) return Promise.reject(new Error('This Windows runtime cannot read dropped file paths. Update WebView2 and retry.'));
    return new Promise((resolve, reject) => {
      const requestId = 'files:' + (++nativeFileSequence) + ':' + crypto.randomUUID();
      const timer = setTimeout(() => {
        nativeFileRequests.delete(requestId);
        reject(new Error('Windows did not answer the file drop. Try dragging the file again.'));
      }, 5000);
      nativeFileRequests.set(requestId, { files, resolve, reject, timer });
      try { nativeFileHost.postMessageWithAdditionalObjects(JSON.stringify({ type: 'spale:file-paths', requestId, count: files.length }), files); }
      catch (error) { clearTimeout(timer); nativeFileRequests.delete(requestId); reject(new Error('Could not read the dropped files from Windows.')); }
    });
  };
  nativeFileHost?.addEventListener('message', event => {
    const result = event.data;
    if (!result || result.type !== 'spale:file-paths-result') return;
    const pending = nativeFileRequests.get(result.requestId);
    if (!pending) return;
    nativeFileRequests.delete(result.requestId); clearTimeout(pending.timer);
    if (result.error || !Array.isArray(result.paths) || result.paths.length !== pending.files.length || result.paths.some(path => typeof path !== 'string')) {
      pending.reject(new Error(typeof result.error === 'string' ? result.error : 'Windows returned an incomplete file drop.'));
      return;
    }
    pending.files.forEach((file, index) => nativeFilePaths.set(file, result.paths[index]));
    pending.resolve(result.paths);
  });
  window.addEventListener('pagehide', () => {
    for (const request of nativeFileRequests.values()) {
      clearTimeout(request.timer); request.reject(new Error('The file drop was cancelled because the window changed.'));
    }
    nativeFileRequests.clear();
  });

  const SYNC = {
    isFloatingWindow: () => params().has('floating'),
    getFloatingPanelInfo: () => {
      const p = params();
      const configStr = p.get('config');
      const decodeUtf8Base64 = (b64) => {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
        return new TextDecoder('utf-8').decode(bytes);
      };
      let config = {};
      if (configStr) {
        try { config = JSON.parse(decodeUtf8Base64(configStr)); }
        catch (err) { log('floating', 'failed to decode config payload: ' + err); }
      }
      return {
        panelId: p.get('panelId') || '',
        component: p.get('component') || '',
        config,
      };
    },
    clipboardReadText: () => clip.text || '',
    clipboardHasImage: () => !!clip.hasImage,
    clipboardReadImage: () => clip.imagePath || '',
    clipboardReadFiles: () => clip.files || [],
    getPathForFile: file => nativeFilePaths.get(file) || '',
    getPathsForFiles: resolveNativeFiles,
  };

  const listeners = new Map();
  let channelOpen = false;
  let callId = 0;

  const ASYNC = new Set([
    'cliPrepareLaunch', 'cliUpdateNow',
    'appUpdateCheck',
    'claudeCodeDetect', 'claudeSessionsList', 'claudeLastMode', 'customApi',
    'agentUsageBatch',
    'toolchainDetectAll', 'toolchainDetectOne',
    'aiListModels', 'assistChat', 'summarizeTerminalContext', 'aiCompleteCode', 'nameConversation',
    'androidRestartAdb', 'androidGetDeviceScreenSize', 'androidFilesList',
    'androidFilesPull', 'androidFilesPush', 'androidInstallApk',
    'androidUninstallApp', 'androidLaunchApp', 'androidWifiPair',
    'androidWifiConnect', 'androidScanMdns',
    'androidDetectToolchain', 'androidListAvds', 'androidCreateAvd',
    'androidDeleteAvd', 'androidLaunchEmulator', 'androidKillEmulator', 'androidListEmulatorGpuAdapters',
    'androidStartStreamMirror', 'androidStartScreenMirror', 'androidDeviceTouch',
    'androidListSystemImages', 'androidListDeviceProfiles',
    'androidInstallSystemImage', 'androidInstallToolAsync',
    'androidInstallSdkComponent', 'androidInstallSdkComponentAsync',
    'gameModeOpenWindows', 'setupDetect', 'setupAddToPath', 'setupRun',
    'androidCreateProject', 'androidCheckToolUpdates',
    'overlayToggle', 'overlayShowHint',
    'floatCreate',
    'selectDirectory', 'selectFile', 'androidSelectDirectory', 'androidSelectFile',
    'systemSelectFiles', 'systemSaveFile',
    'projectOpen', 'projectSaveAs',
    'showConfirmDialog', 'showInputDialog', 'showCloseDialog', 'showAdminConsent',
    'browserMount', 'browserCapture', 'browserCaptureToFile',
    'terminalDetectShells',
    'gitDiscoverRepositories', 'gitGetDiffText', 'gitReviewDiffs',
    'gitGetHistoryComparison', 'gitGetCommitDiff', 'gitCreateWorktree',
  ]);

  const EVENT_OF = {
    onRemoteRequest: 'remote:request',
    onRemoteEvent: 'remote:event',
    onOtherSpaces: 'otherSpaces:heard',
    onAddonsOpen: 'spalestudio:open-addons',
    onBrowserState: 'browser:state',
    onBrowserOpenUrl: 'browser:openUrl',
    onTrayAction: 'tray:action',
    onLanguageChanged: 'language:changed',
    onClaudeStream: 'claude:stream',
    onClaudeDone: 'claude:done',
    onClaudeError: 'claude:error',
    onClaudeStopped: 'claude:stopped',
    onClaudeCodeStatus: 'claude:codeStatus',
    onBeforeClose: 'app:before-close',
    onAppUpdate: 'app-update:state',
    onAgentDraftPrepareClose: 'agent-drafts:prepare-close',
    onAgentDraftReleaseClose: 'agent-drafts:release-close',
    onAgentDraftRequestClose: 'agent-drafts:request-close',
    onFlushSession: 'app:flush-session',
    onWindowMaximizedChange: 'window:maximized',
    onFloatClosed: 'float:closed',
    onFloatTabDrag: 'float:tabDrag',
    onFloatTabDropDone: 'float:tabDropDone',
    onAutomationFloatingRequest: 'automation:floating-request',
    onAutomationFloatingRelease: 'automation:floating-release',
    onOwnerViewRequest: 'owner-view:request',
    onFloatDockBack: 'float:dockBack',
    onFloatRequestDockBack: 'float:requestDockBack',
    onFloatTerminalLink: 'float:terminalLink',
    onFileChanged: 'fs:fileChanged',
    onFsTreeChange: 'fs:treeChange',
    onFsTreeFile: 'fs:treeFile',
    onShortcutTriggered: 'shortcut:triggered',
    onSetupProgress: 'setup:progress',
    onClaudeHookEvent: 'claude:hookEvent',
    onCliCapabilities: 'cli:capabilities',
    onCliSlashCommands: 'cli:slashCommands',
    onChatEvent: 'chat:event',
    onMemoryChanged: 'memory:changed',
    onResourceUpdate: 'resource:update',
    onGameModeChanged: 'gameMode:changed',
    onMenuAction: 'menu:action',
    onAgentMovedTo: 'agent:movedTo',
    onNotificationActivate: 'notification:activate',
    onAgentBusMessage: 'agent-bus:message',
    onAgentWorkspaceRequest: 'agent-bus:workspace',
    onBrowserBridge: 'browser-bridge:state',
    onBrowserBridgePoint: 'browser-bridge:point',
    onSwarmPermissionsChanged: 'swarm-permissions:changed',
    onAgentSecretChanged: 'agent-secret:changed',
    onAutomationChanged: 'automation:changed',
    onSwarmWorkflowChanged: 'swarm-workflow:changed',
    onOverlayHint: 'overlay:hint',
    onOverlayInteractive: 'overlay:interactive',
    onOverlayState: 'overlay:state',
    onAndroidLayoutFileChanged: 'android:layoutFileChanged',
    onAndroidInstallProgress: 'android:installProgress',
    onAndroidEmulatorCrash: 'android:emulatorCrash',
    onAndroidStreamFrame: 'android:streamFrame',
    onAndroidStreamState: 'android:streamState',
  };

  const ARGS_OF = {
    'claude:stream': ['sessionId', 'text'],
    'claude:done': ['sessionId', 'text'],
    'claude:error': ['sessionId', 'error'],
    'claude:stopped': ['sessionId'],
    'float:closed': ['panelId'],
    'float:tabDropDone': ['filePath', 'accepted'],
    'float:dockBack': ['panelId', 'component', 'config', 'requestId'],
    'fs:fileChanged': ['path', 'event'],
    'shortcut:triggered': ['id'],
    'tray:action': ['action'],
    'android:layoutFileChanged': ['path', 'event'],
    'android:installProgress': ['id', 'percent', 'message'],
    'android:streamState': ['state', 'provider'],
    'android:emulatorCrash': ['avdName', 'error', 'launchId'],
    'overlay:hint': ['accelerator'],
    'overlay:interactive': ['interactive'],
    'agent:movedTo': null,
  };

  const openChannel = () => {
    if (channelOpen) return;
    channelOpen = true;
    const ch = new (core().Channel)();
    ch.onmessage = (m) => {
      if (!m || !m.event) return;
      const set = listeners.get(m.event);
      if (!set) return;
      const spread = ARGS_OF[m.event];
      const args = spread
        ? spread.map((k) => (m.payload || {})[k])
        : [m.payload];
      for (const cb of Array.from(set)) {
        try { cb(...args); } catch (e) { log('event', m.event + ': ' + e); }
      }
    };
    core().invoke('events_subscribe', { channel: ch }).catch(() => { channelOpen = false; });
  };

  const subscribe = (name, cb) => {
    if (typeof cb !== 'function') return () => {};
    const event = EVENT_OF[name] || name;
    let set = listeners.get(event);
    if (!set) { set = new Set(); listeners.set(event, set); }
    set.add(cb);
    openChannel();
    return () => { set.delete(cb); };
  };

  const terminalListeners = { data: new Set(), exit: new Set() };
  let terminalChannelOpen = false;
  const subscribeTerminal = (wantExit, cb) => {
    if (typeof cb !== 'function') return () => {};
    const set = wantExit ? terminalListeners.exit : terminalListeners.data;
    set.add(cb);
    if (!terminalChannelOpen) {
      terminalChannelOpen = true;
      const ch = new (core().Channel)();
      ch.onmessage = (m) => {
        if (!m) return;
        const isExit = m.exit !== undefined;
        const callbacks = isExit ? terminalListeners.exit : terminalListeners.data;
        for (const listener of Array.from(callbacks)) {
          try {
            if (isExit) listener(m.id, m.exit);
            else listener(m.id, m.data, { archiveId: m.archiveId, seq: m.seq, cursor: m.cursor, archiveError: m.archiveError });
          } catch (error) { log('terminal', String(error)); }
        }
      };
      core().invoke('terminal_subscribe', { channel: ch }).catch(() => { terminalChannelOpen = false; });
    }
    return () => set.delete(cb);
  };

  const frameListeners = new Set();
  let frameChannel = null, frameSerial = 0;
  const subscribeFrame = cb => {
    if (typeof cb !== 'function') return () => {};
    frameListeners.add(cb);
    if (!frameChannel) {
      const ch = new (core().Channel)();
      const entry = { ch, id: ++frameSerial }; frameChannel = entry;
      ch.onmessage = message => {
        if (frameChannel !== entry || !message) return;
        try {
          const bytes = message instanceof ArrayBuffer ? new Uint8Array(message) : new Uint8Array(message.buffer || message);
          const headerLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
          if (headerLength > bytes.byteLength - 4) return;
          const meta = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + headerLength)));
          for (const listener of Array.from(frameListeners)) {
            try { listener(bytes.subarray(4 + headerLength), meta); } catch(error) { log('frame',String(error)); }
          }
        } catch(error) { log('frame', String(error)); }
        finally { core().invoke('frames_ack',{id:entry.id}).catch(()=>{}); }
      };
      entry.ready=core().invoke('frames_subscribe',{channel:ch,id:entry.id}).catch(() => {if(frameChannel===entry)frameChannel=null;});
    }
    return () => {
      frameListeners.delete(cb);
      if (!frameListeners.size && frameChannel) {
        const id=frameChannel.id;frameChannel=null;
        core().invoke('frames_unsubscribe',{id}).catch(() => {});
      }
    };
  };

  // A call the native side answers later, with an event that carries the call's own id.
  const slow = (name, args) => new Promise((resolve) => {
    const id = name + ':' + (++callId);
    const off = subscribe('call:done', (m) => {
      if (!m || m.id !== id) return;
      off();
      resolve(m.result);
    });
    const preview=name==='androidStartStreamMirror'||name==='androidStartScreenMirror';
    const subscribed=preview?frameChannel:null;
    Promise.resolve(subscribed?.ready).then(()=>{
      if(preview&&(!subscribed||subscribed!==frameChannel)){off();resolve({success:false,error:'Preview cancelled'});return;}
      return call(name,[...args,id]);
    }).catch(()=>{off();resolve(null);});
  });

  // What `window.spalestudio.<name>(...args)` does, for every name.
  const bridgeCall = (name, args) => {
    if (name === 'jslog') return log(...args);
    if (name in SYNC) return SYNC[name](...args);
    if (name === 'onTerminalData' || name === 'onTerminalExit') return subscribeTerminal(name === 'onTerminalExit', args[0]);
    if (name === 'onAndroidStreamFrame') return subscribeFrame(args[0]);
    if (/^on[A-Z]/.test(name)) return subscribe(name, args[0]);
    if (ASYNC.has(name)) return slow(name, args);
    return call(name, args);
  };

  // The protocol's one way in (docs/protocol.md, "The window's calls"). A method the page answers goes to the
  // page, which hands over its answerer and the names it answers once it is up (`installRemoteControl`); any
  // other `bridge.<name>` is the call of that name, its arguments in `args`. The window's own requests and those
  // of a client outside it both come through here; an outside one carries the number of its connection, so what
  // the page pushes goes back over it, and was let through beforehand by `src/renderer/lib/remote-bridge.ts`.
  let pageAnswers = null;
  let pageMethods = new Set();
  const request = (method, params, conn) => {
    if (pageMethods.has(method)) return pageAnswers(method, params || {}, conn);
    if (typeof method === 'string' && method.startsWith('bridge.')) {
      return bridgeCall(method.slice(7), params && Array.isArray(params.args) ? params.args : []);
    }
    return Promise.reject(new Error(pageAnswers ? 'This SpaleStudio does not do that.' : 'SpaleStudio is still starting.'));
  };

  const handler = {
    get(_t, name) {
      if (typeof name !== 'string') return undefined;
      if (name === 'then' || name === 'toJSON') return undefined;
      if (name === 'request') return request;
      if (name === 'answerRequests') {
        return (answer, names) => {
          pageAnswers = typeof answer === 'function' ? answer : null;
          pageMethods = new Set(pageAnswers && Array.isArray(names) ? names : []);
        };
      }
      return (...args) => request('bridge.' + name, { args });
    },
    has() { return true; },
  };

  window.spalestudio = new Proxy({}, handler);

  const DRAG_REGION = '.topbar, .window-drag-strip, .sidebar-header, .float-titlebar-drag, .drag-region';
  const NOT_DRAGGABLE = '.no-drag, button, input, a, select, textarea, [contenteditable="true"], [role="menu"], [role="menuitem"], [role="textbox"]';
  const DRAG_THRESHOLD = 4;
  window.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    const t = e.target;
    if (!t || !t.closest) return;
    if (!t.closest(DRAG_REGION)) return;
    if (t.closest(NOT_DRAGGABLE)) return;
    e.preventDefault();
    if (e.detail >= 2) { call('windowToggleMaximize', []).catch(() => {}); return; }
    const startX = e.screenX, startY = e.screenY;
    const onMove = (m) => {
      if (Math.abs(m.screenX - startX) < DRAG_THRESHOLD && Math.abs(m.screenY - startY) < DRAG_THRESHOLD) return;
      cleanup();
      call('windowStartDrag', []).catch(() => {});
    };
    const cleanup = () => {
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('mouseup', cleanup, true);
    };
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('mouseup', cleanup, true);
  });
})();
