/* ==========================================================================
   CashLogger — Personal Finance & Wealth Allocation Application Logic
   Pure Vanilla ES6+ | LocalStorage Key: wonx_wealth_ledger_v1
   Optional Cloud Sync: Google Identity Services + Google Drive appDataFolder
   ========================================================================== */

(() => {
  'use strict';

  const STORAGE_KEY = 'wonx_wealth_ledger_v1';
  const CLOUD_CONFIG_KEY = 'wonx_wealth_cloud_config_v1';
  const CLOUD_SESSION_KEY = 'wonx_wealth_google_session_v1';
  const DRIVE_STATE_FILENAME = 'cashlogger_state_v1.json';
  const GOOGLE_OAUTH_SCOPES = 'https://www.googleapis.com/auth/drive.appdata openid email profile';
  const DRIVE_APPDATA_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
  const AUTO_SYNC_DEBOUNCE_MS = 2500;

  const CATEGORIES = [
    'Food & Dining',
    'Kos & Utilities',
    'Transport',
    'Tech & Setup',
    'Freelance Income',
    'Monthly Allowance',
    'Investment',
    'Misc'
  ];

  const VALID_TYPES = ['Expense', 'Income', 'Transfer'];

  const idrFormatter = new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: 0
  });

  /* ------------------------------------------------------------------------
     Utility Helpers
     ------------------------------------------------------------------------ */

  function formatIDR(value, { signed = false } = {}) {
    const num = Math.round(Number(value) || 0);
    const absFormatted = idrFormatter.format(Math.abs(num));
    if (num < 0) {
      return `-Rp ${absFormatted}`;
    }
    if (signed && num > 0) {
      return `+Rp ${absFormatted}`;
    }
    return `Rp ${absFormatted}`;
  }

  function getLocalTodayISO() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function getLocalCurrentMonth() {
    return getLocalTodayISO().slice(0, 7);
  }

  function shiftYearMonth(ym, deltaMonths) {
    const [yStr, mStr] = ym.split('-');
    const d = new Date(Number(yStr), Number(mStr) - 1 + deltaMonths, 1);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
  }

  function formatMonthLabel(ym) {
    if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return ym;
    const [y, m] = ym.split('-').map(Number);
    const date = new Date(y, m - 1, 1);
    return date.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  }

  function formatDateTimeShort(isoStr) {
    if (!isoStr) return 'Never';
    const dt = new Date(isoStr);
    if (Number.isNaN(dt.getTime())) return String(isoStr);
    return dt.toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function getRemainingDaysInfo(activeYM) {
    const [year, month] = activeYM.split('-').map(Number);
    const daysInMonth = new Date(year, month, 0).getDate();
    const currentYM = getLocalCurrentMonth();
    const now = new Date();

    if (activeYM === currentYM) {
      const remaining = Math.max(1, daysInMonth - now.getDate() + 1);
      return {
        remainingDays: remaining,
        daysInMonth,
        status: 'current',
        label: `${remaining}d left (incl. today)`
      };
    }
    if (activeYM > currentYM) {
      return {
        remainingDays: daysInMonth,
        daysInMonth,
        status: 'future',
        label: `${daysInMonth}d planned month`
      };
    }
    return {
      remainingDays: 1,
      daysInMonth,
      status: 'past',
      label: 'Month ended'
    };
  }

  function generateId(prefix = 'id') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function escapeHTML(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isTouchOrMobileViewport() {
    return window.matchMedia('(max-width: 768px), (pointer: coarse)').matches;
  }

  /* ------------------------------------------------------------------------
     Pre-Seeded Initial Default State
     ------------------------------------------------------------------------ */

  function createInitialState() {
    return {
      version: 1,
      updatedAt: new Date().toISOString(),
      accounts: [
        // Liquid Bank & E-Wallets
        { id: 'acc_bca', name: 'BCA', group: 'liquid', balance: 7595000, isSeeded: true },
        { id: 'acc_blu', name: 'Blu', group: 'liquid', balance: 95000, isSeeded: true },
        { id: 'acc_gopay', name: 'GoPay', group: 'liquid', balance: 122000, isSeeded: true },
        { id: 'acc_dana', name: 'DANA', group: 'liquid', balance: 9000, isSeeded: true },
        { id: 'acc_shopee', name: 'Shopee', group: 'liquid', balance: 600, isSeeded: true },
        // Physical Cash
        { id: 'acc_cash_home', name: 'Cash Reserve (Home)', group: 'cash', balance: 2100000, isSeeded: true },
        { id: 'acc_wallet', name: 'Wallet', group: 'cash', balance: 82000, isSeeded: true },
        // Investments & Precious Metals (Brokerage / Mutual Funds)
        { id: 'acc_stockbit', name: 'Stockbit', group: 'investment', balance: 0, isSeeded: true },
        { id: 'acc_bibit', name: 'Bibit', group: 'investment', balance: 0, isSeeded: true }
      ],
      goldConfig: {
        grams: 2,
        costBasis: 5172000, // 2,586,000 IDR / g
        marketPricePerGram: 2586000
      },
      foodBudgetConfig: {
        monthlyCap: 2000000,
        ruleMode: 'category_or_accounts',
        designatedAccountIds: []
      },
      allocationJars: [
        {
          id: 'jar_emergency',
          name: 'Emergency Reserve',
          percentage: 30,
          fromAccountId: 'acc_bca',
          toAccountId: 'acc_cash_home'
        },
        {
          id: 'jar_investments',
          name: 'Stockbit / Bibit / Gold',
          percentage: 50,
          fromAccountId: 'acc_bca',
          toAccountId: 'acc_bibit'
        },
        {
          id: 'jar_gear',
          name: 'PC & Gear Upgrade',
          percentage: 20,
          fromAccountId: 'acc_bca',
          toAccountId: 'acc_blu'
        }
      ],
      transactions: []
    };
  }

  /* ------------------------------------------------------------------------
     Application & Cloud Sync Runtime State
     ------------------------------------------------------------------------ */

  let state = loadState();
  let cloudConfig = loadCloudConfig();
  let activeMonth = getLocalCurrentMonth();
  let jarSourceMode = 'surplus'; // 'surplus' | 'custom'
  let pendingXlsxRows = [];
  let confirmCallback = null;

  const syncRuntime = {
    accessToken: null,
    expiresAt: 0,
    user: null, // { name, email, picture }
    status: 'Offline / Local Only', // 'Synced' | 'Syncing...' | 'Offline / Local Only' | 'Needs Config' | 'Error'
    detail: 'Working locally via browser storage.',
    errorMessage: '',
    isBusy: false,
    hasUnpushedChanges: false,
    autoSyncTimer: null,
    tokenClient: null,
    tokenClientIdUsed: '',
    pendingRemotePull: null // { data, syncedAt, fileId, summary }
  };

  function validateStateShape(candidate) {
    if (!candidate || typeof candidate !== 'object') return false;
    if (!Array.isArray(candidate.accounts) || candidate.accounts.length === 0) return false;
    if (!Array.isArray(candidate.transactions)) return false;
    if (!candidate.goldConfig || typeof candidate.goldConfig !== 'object') return false;
    if (!candidate.foodBudgetConfig || typeof candidate.foodBudgetConfig !== 'object') return false;
    if (!Array.isArray(candidate.allocationJars)) return false;
    return true;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        const seeded = createInitialState();
        localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded));
        return seeded;
      }
      const parsed = JSON.parse(raw);
      if (!validateStateShape(parsed)) {
        const seeded = createInitialState();
        localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded));
        return seeded;
      }
      if (!parsed.updatedAt) {
        parsed.updatedAt = new Date().toISOString();
      }
      return parsed;
    } catch (err) {
      console.warn('Storage read fallback to seeded state:', err);
      return createInitialState();
    }
  }

  function saveState({ triggerAutoSync = true, markModified = true } = {}) {
    if (markModified) {
      state.updatedAt = new Date().toISOString();
      if (isGoogleSessionValid()) {
        syncRuntime.hasUnpushedChanges = true;
      }
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      showToast('Could not write to localStorage. Check browser storage settings.', 'error');
    }

    refreshSyncStatusState();
    renderCloudSyncUI();

    if (triggerAutoSync && cloudConfig.autoSync && isGoogleSessionValid() && navigator.onLine) {
      scheduleAutoSyncPush();
    }
  }

  function createDefaultCloudConfig() {
    return {
      clientId: '',
      autoSync: true,
      syncOnOpen: true,
      lastSyncedAt: null,
      lastSyncFileId: null,
      lastAccountEmail: '',
      lastAccountName: ''
    };
  }

  function loadCloudConfig() {
    try {
      const raw = localStorage.getItem(CLOUD_CONFIG_KEY);
      if (!raw) return createDefaultCloudConfig();
      const parsed = JSON.parse(raw);
      return {
        ...createDefaultCloudConfig(),
        ...(parsed && typeof parsed === 'object' ? parsed : {})
      };
    } catch (err) {
      return createDefaultCloudConfig();
    }
  }

  function saveCloudConfig() {
    try {
      localStorage.setItem(CLOUD_CONFIG_KEY, JSON.stringify(cloudConfig));
    } catch (err) {
      console.warn('Could not persist cloud config:', err);
    }
  }

  function loadSessionToken() {
    try {
      const raw = sessionStorage.getItem(CLOUD_SESSION_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        typeof parsed.accessToken === 'string' &&
        parsed.accessToken &&
        Number(parsed.expiresAt) > Date.now() + 30000 &&
        cloudConfig.clientId &&
        parsed.clientId === cloudConfig.clientId
      ) {
        syncRuntime.accessToken = parsed.accessToken;
        syncRuntime.expiresAt = Number(parsed.expiresAt);
        syncRuntime.user = parsed.user || null;
      } else {
        sessionStorage.removeItem(CLOUD_SESSION_KEY);
      }
    } catch (err) {
      // Ignore sessionStorage restrictions in private contexts
    }
  }

  function persistSessionToken() {
    try {
      if (!syncRuntime.accessToken) {
        sessionStorage.removeItem(CLOUD_SESSION_KEY);
        return;
      }
      sessionStorage.setItem(
        CLOUD_SESSION_KEY,
        JSON.stringify({
          clientId: cloudConfig.clientId,
          accessToken: syncRuntime.accessToken,
          expiresAt: syncRuntime.expiresAt,
          user: syncRuntime.user
        })
      );
    } catch (err) {
      // Non-fatal if sessionStorage is disabled
    }
  }

  function clearGoogleSession() {
    if (syncRuntime.autoSyncTimer) {
      clearTimeout(syncRuntime.autoSyncTimer);
      syncRuntime.autoSyncTimer = null;
    }
    syncRuntime.accessToken = null;
    syncRuntime.expiresAt = 0;
    syncRuntime.user = null;
    syncRuntime.hasUnpushedChanges = false;
    syncRuntime.pendingRemotePull = null;
    persistSessionToken();
  }

  function isGoogleSessionValid() {
    return Boolean(syncRuntime.accessToken && Date.now() < syncRuntime.expiresAt - 15000);
  }

  /* ------------------------------------------------------------------------
     Account & Ledger Math Engine
     ------------------------------------------------------------------------ */

  function getAccountById(id) {
    return state.accounts.find((a) => a.id === id) || null;
  }

  function findAccountByName(name) {
    const clean = String(name || '').trim().toLowerCase();
    if (!clean) return null;
    return state.accounts.find((a) => a.name.trim().toLowerCase() === clean) || null;
  }

  function applyTransactionBalanceEffect(tx, direction = 1, targetAccounts = state.accounts) {
    const amt = Math.round(Number(tx.amount) || 0) * direction;
    const findAcc = (id) => targetAccounts.find((a) => a.id === id) || null;
    const fromAcc = findAcc(tx.fromAccountId);

    if (tx.type === 'Expense') {
      if (fromAcc) fromAcc.balance = Math.round(fromAcc.balance - amt);
    } else if (tx.type === 'Income') {
      if (fromAcc) fromAcc.balance = Math.round(fromAcc.balance + amt);
    } else if (tx.type === 'Transfer') {
      const toAcc = findAcc(tx.toAccountId);
      if (fromAcc) fromAcc.balance = Math.round(fromAcc.balance - amt);
      if (toAcc) toAcc.balance = Math.round(toAcc.balance + amt);
    }
  }

  function doesTxCountTowardFood(tx) {
    if (tx.type !== 'Expense') return false;
    const cfg = state.foodBudgetConfig;
    const isFoodCat = tx.category === 'Food & Dining';
    const designated = Array.isArray(cfg.designatedAccountIds) ? cfg.designatedAccountIds : [];
    const isDesignatedAcc = designated.includes(tx.fromAccountId);

    switch (cfg.ruleMode) {
      case 'category_only':
        return isFoodCat;
      case 'accounts_only':
        return isDesignatedAcc;
      case 'category_in_accounts':
        return designated.length > 0 ? isFoodCat && isDesignatedAcc : isFoodCat;
      case 'category_or_accounts':
      default:
        return isFoodCat || isDesignatedAcc;
    }
  }

  function computeStateSummary(targetState) {
    let accountsSum = 0;
    for (const acc of targetState.accounts || []) {
      accountsSum += Math.round(Number(acc.balance) || 0);
    }
    const grams = Number(targetState.goldConfig?.grams) || 0;
    const marketPrice = Math.round(Number(targetState.goldConfig?.marketPricePerGram) || 0);
    const goldLive = Math.round(grams * marketPrice);
    return {
      accountsCount: Array.isArray(targetState.accounts) ? targetState.accounts.length : 0,
      transactionsCount: Array.isArray(targetState.transactions) ? targetState.transactions.length : 0,
      netWorth: accountsSum + goldLive
    };
  }

  function computeMetrics() {
    let liquidTotal = 0;
    let cashTotal = 0;
    let brokerageTotal = 0;

    for (const acc of state.accounts) {
      const bal = Math.round(Number(acc.balance) || 0);
      if (acc.group === 'liquid') liquidTotal += bal;
      else if (acc.group === 'cash') cashTotal += bal;
      else if (acc.group === 'investment') brokerageTotal += bal;
    }

    const grams = Number(state.goldConfig.grams) || 0;
    const goldCostBasis = Math.round(Number(state.goldConfig.costBasis) || 0);
    const goldMarketPrice = Math.round(Number(state.goldConfig.marketPricePerGram) || 0);
    const goldLiveValue = Math.round(grams * goldMarketPrice);
    const goldPnl = goldLiveValue - goldCostBasis;
    const goldPnlPct = goldCostBasis > 0 ? (goldPnl / goldCostBasis) * 100 : 0;

    const investmentTotal = brokerageTotal + goldLiveValue;
    const liquidAndCash = liquidTotal + cashTotal;
    const netWorth = liquidAndCash + investmentTotal;

    // Active month cash-flow metrics
    let monthlyIncome = 0;
    let monthlyExpense = 0;
    let monthlyFoodSpent = 0;
    let monthlyTransfers = 0;
    let monthlyJarAllocated = 0;
    const categoryTotals = {};

    for (const tx of state.transactions) {
      if (!tx.date || tx.date.slice(0, 7) !== activeMonth) continue;
      const amt = Math.round(Number(tx.amount) || 0);

      if (tx.type === 'Income') {
        monthlyIncome += amt;
      } else if (tx.type === 'Expense') {
        monthlyExpense += amt;
        if (doesTxCountTowardFood(tx)) {
          monthlyFoodSpent += amt;
        }
        categoryTotals[tx.category] = (categoryTotals[tx.category] || 0) + amt;
      } else if (tx.type === 'Transfer') {
        monthlyTransfers += amt;
        if (tx.isJarAllocation) {
          monthlyJarAllocated += amt;
        }
      }
    }

    const monthlySurplus = monthlyIncome - monthlyExpense;
    const deployableSurplus = Math.max(0, monthlySurplus - monthlyJarAllocated);

    const daysInfo = getRemainingDaysInfo(activeMonth);
    const foodCap = Math.round(Number(state.foodBudgetConfig.monthlyCap) || 0);
    const foodRemaining = foodCap - monthlyFoodSpent;
    const foodDailySafe = Math.round(foodRemaining / daysInfo.remainingDays);

    // Overall daily safe-to-spend for non-food personal cash flow:
    // Reserves any remaining food budget out of monthly surplus so non-food spending never cannibalizes food allowance.
    const nonFoodExpense = monthlyExpense - monthlyFoodSpent;
    const reservedFood = Math.max(0, foodRemaining);
    const nonFoodPool = monthlyIncome > 0 ? monthlySurplus - reservedFood : 0;
    const nonFoodDailySafe = monthlyIncome > 0 ? Math.round(nonFoodPool / daysInfo.remainingDays) : 0;

    return {
      liquidTotal,
      cashTotal,
      brokerageTotal,
      grams,
      goldCostBasis,
      goldMarketPrice,
      goldLiveValue,
      goldPnl,
      goldPnlPct,
      investmentTotal,
      liquidAndCash,
      netWorth,
      monthlyIncome,
      monthlyExpense,
      monthlyFoodSpent,
      nonFoodExpense,
      monthlyTransfers,
      monthlyJarAllocated,
      monthlySurplus,
      deployableSurplus,
      daysInfo,
      foodCap,
      foodRemaining,
      foodDailySafe,
      nonFoodDailySafe,
      categoryTotals
    };
  }

  /* ------------------------------------------------------------------------
     DOM Rendering
     ------------------------------------------------------------------------ */

  function renderAll() {
    const metrics = computeMetrics();
    renderMonthControls();
    renderKpiBar(metrics);
    renderAccountsAndGold(metrics);
    renderPortfolioChart(metrics);
    renderAllocationJars(metrics);
    renderCategorySpending(metrics);
    populateFilterOptions();
    renderLedgerTable();
    renderCloudSyncUI();
  }

  function renderMonthControls() {
    const monthInput = document.getElementById('activeMonthInput');
    if (monthInput.value !== activeMonth) {
      monthInput.value = activeMonth;
    }
    const badge = document.getElementById('kpiActiveMonthBadge');
    badge.textContent = formatMonthLabel(activeMonth);
  }

  function renderKpiBar(m) {
    // 1. Total Net Worth
    document.getElementById('kpiNetWorth').textContent = formatIDR(m.netWorth);
    document.getElementById('kpiLiquidCashTotal').textContent = formatIDR(m.liquidAndCash);

    const totalAssetsCount = state.accounts.length + 1; // +1 for UBS Gold
    document.getElementById('kpiAssetCountPill').textContent = `${totalAssetsCount} Assets`;

    const goldPnlEl = document.getElementById('kpiGoldPnl');
    const pctStr = `${m.goldPnl >= 0 ? '+' : ''}${m.goldPnlPct.toFixed(2)}%`;
    goldPnlEl.textContent = `${formatIDR(m.goldPnl, { signed: true })} (${pctStr})`;
    goldPnlEl.className = `mono ${m.goldPnl > 0 ? 'text-positive' : m.goldPnl < 0 ? 'text-negative' : ''}`;

    // 2. Food Allowance Safe-to-Spend
    const foodDailyEl = document.getElementById('kpiFoodDailySafe');
    foodDailyEl.textContent = formatIDR(m.foodDailySafe);
    foodDailyEl.className = `kpi-value mono ${m.foodDailySafe < 0 ? 'text-negative' : ''}`;

    const usedRatio = m.foodCap > 0 ? Math.min(100, Math.max(0, (m.monthlyFoodSpent / m.foodCap) * 100)) : 0;
    const fillEl = document.getElementById('kpiFoodProgressFill');
    fillEl.style.width = `${usedRatio.toFixed(1)}%`;
    if (m.foodRemaining < 0 || usedRatio >= 95) {
      fillEl.style.backgroundColor = 'var(--status-negative)';
    } else if (usedRatio >= 75) {
      fillEl.style.backgroundColor = 'var(--status-warning)';
    } else {
      fillEl.style.backgroundColor = 'var(--status-positive)';
    }

    const remEl = document.getElementById('kpiFoodRemaining');
    remEl.textContent = `${formatIDR(m.foodRemaining)} / ${formatIDR(m.foodCap)}`;
    remEl.className = `mono ${m.foodRemaining < 0 ? 'text-negative' : ''}`;

    document.getElementById('kpiFoodDaysLabel').textContent = m.daysInfo.label;
    document.getElementById('kpiFoodSpentLabel').textContent = `Spent: ${formatIDR(m.monthlyFoodSpent)}`;

    // 3. Monthly Net Cash Flow & Surplus
    const surplusEl = document.getElementById('kpiMonthlySurplus');
    surplusEl.textContent = formatIDR(m.monthlySurplus, { signed: m.monthlySurplus !== 0 });
    surplusEl.className = `kpi-value mono ${
      m.monthlySurplus > 0 ? 'text-positive' : m.monthlySurplus < 0 ? 'text-negative' : ''
    }`;

    document.getElementById('kpiMonthlyIncome').textContent = `+${formatIDR(m.monthlyIncome)}`;
    document.getElementById('kpiMonthlyExpense').textContent = `-${formatIDR(m.monthlyExpense)}`;

    const nonFoodEl = document.getElementById('kpiNonFoodDailySafe');
    if (m.monthlyIncome === 0 && m.nonFoodExpense > 0) {
      nonFoodEl.textContent = `Out: ${formatIDR(m.nonFoodExpense)}`;
      nonFoodEl.className = 'mono text-warning';
    } else {
      nonFoodEl.textContent = `${formatIDR(m.nonFoodDailySafe)} / day`;
      nonFoodEl.className = `mono ${m.nonFoodDailySafe < 0 ? 'text-negative' : ''}`;
    }

    // 4. Unallocated / Deployable Surplus
    const deployEl = document.getElementById('kpiDeployableSurplus');
    deployEl.textContent = formatIDR(m.deployableSurplus);
    deployEl.className = `kpi-value mono ${m.deployableSurplus > 0 ? 'text-positive' : ''}`;

    document.getElementById('kpiAllocatedThisMonth').textContent = formatIDR(m.monthlyJarAllocated);
    document.getElementById('kpiTransferVolume').textContent = formatIDR(m.monthlyTransfers);
  }

  function renderAccountsAndGold(m) {
    document.getElementById('sumLiquidGroup').textContent = formatIDR(m.liquidTotal);
    document.getElementById('sumCashGroup').textContent = formatIDR(m.cashTotal);
    document.getElementById('sumInvestmentGroup').textContent = formatIDR(m.investmentTotal);

    const groups = {
      liquid: document.getElementById('liquidAccountsContainer'),
      cash: document.getElementById('cashAccountsContainer'),
      investment: document.getElementById('investmentAccountsContainer')
    };

    Object.values(groups).forEach((el) => {
      el.innerHTML = '';
    });

    for (const acc of state.accounts) {
      const container = groups[acc.group] || groups.liquid;
      const card = document.createElement('div');
      card.className = 'account-card';
      const balClass = acc.balance === 0 ? 'account-balance mono zero-balance' : 'account-balance mono';

      card.innerHTML = `
        <div class="account-card-top">
          <span class="account-name" title="${escapeHTML(acc.name)}">${escapeHTML(acc.name)}</span>
          <button type="button" class="account-reconcile-btn" data-edit-account="${escapeHTML(acc.id)}">
            Reconcile
          </button>
        </div>
        <div class="${balClass}">${formatIDR(acc.balance)}</div>
      `;
      container.appendChild(card);
    }

    // Render UBS Gold Card
    const gramsLabel = Number.isInteger(m.grams) ? m.grams : m.grams.toFixed(2);
    document.getElementById('goldCardTitle').textContent = `UBS Gold (${gramsLabel}g)`;

    const avgBasisPerGram = m.grams > 0 ? Math.round(m.goldCostBasis / m.grams) : 0;
    document.getElementById('goldBasisText').textContent =
      `Cost Basis: ${formatIDR(m.goldCostBasis)} (${formatIDR(avgBasisPerGram)} / g)`;

    document.getElementById('goldLiveValuation').textContent = formatIDR(m.goldLiveValue);

    const goldCardPnl = document.getElementById('goldCardPnl');
    const pctStr = `${m.goldPnl >= 0 ? '+' : ''}${m.goldPnlPct.toFixed(2)}%`;
    goldCardPnl.textContent = `P&L: ${formatIDR(m.goldPnl, { signed: true })} (${pctStr})`;
    goldCardPnl.className = `gold-pnl mono ${
      m.goldPnl > 0 ? 'text-positive' : m.goldPnl < 0 ? 'text-negative' : 'text-secondary'
    }`;

    const priceInput = document.getElementById('goldMarketPriceInput');
    if (document.activeElement !== priceInput) {
      priceInput.value = m.goldMarketPrice;
    }
  }

  function renderPortfolioChart(m) {
    const canvas = document.getElementById('netWorthCanvas');
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const size = 140;

    if (canvas.width !== size * dpr) {
      canvas.width = size * dpr;
      canvas.height = size * dpr;
      canvas.style.width = `${size}px`;
      canvas.style.height = `${size}px`;
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, size, size);

    const segments = [
      { label: 'Liquid Bank & Wallets', value: Math.max(0, m.liquidTotal), color: '#E0A39A' },
      { label: 'UBS Gold (Live)', value: Math.max(0, m.goldLiveValue), color: '#E8B86B' },
      { label: 'Physical Cash', value: Math.max(0, m.cashTotal), color: '#B76E79' },
      { label: 'Stockbit & Bibit', value: Math.max(0, m.brokerageTotal), color: '#6BCB9B' }
    ];

    const total = segments.reduce((acc, s) => acc + s.value, 0);
    const cx = size / 2;
    const cy = size / 2;
    const radius = 54;
    const lineWidth = 15;

    if (total <= 0) {
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = '#2E2428';
      ctx.lineWidth = lineWidth;
      ctx.stroke();
      document.getElementById('chartTopShare').textContent = '0%';
    } else {
      let startAngle = -Math.PI / 2;
      for (const seg of segments) {
        if (seg.value <= 0) continue;
        const sliceAngle = (seg.value / total) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, startAngle, startAngle + sliceAngle);
        ctx.strokeStyle = seg.color;
        ctx.lineWidth = lineWidth;
        ctx.stroke();
        startAngle += sliceAngle;
      }

      const largest = segments.reduce((best, cur) => (cur.value > best.value ? cur : best), segments[0]);
      const topPct = Math.round((largest.value / total) * 100);
      document.getElementById('chartTopShare').textContent = `${topPct}%`;
    }

    ctx.restore();

    // Render Legend
    const legendEl = document.getElementById('portfolioLegend');
    legendEl.innerHTML = segments
      .map((seg) => {
        const pct = total > 0 ? ((seg.value / total) * 100).toFixed(1) : '0.0';
        return `
          <div class="legend-item">
            <div class="legend-top">
              <span class="legend-name">
                <span class="legend-dot" style="background:${seg.color}"></span>
                ${escapeHTML(seg.label)}
              </span>
              <span class="mono">${formatIDR(seg.value)} <span class="text-muted">(${pct}%)</span></span>
            </div>
            <div class="legend-bar">
              <div class="legend-bar-fill" style="width:${pct}%;background:${seg.color}"></div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderAllocationJars(m) {
    const customInput = document.getElementById('jarCustomAmountInput');
    const customPool = Math.max(0, Math.round(Number(customInput.value) || 0));
    const pool = jarSourceMode === 'surplus' ? m.deployableSurplus : customPool;

    document.getElementById('jarActivePoolValue').textContent = formatIDR(pool);
    document.getElementById('jarSurplusPoolWrap').hidden = jarSourceMode !== 'surplus';
    document.getElementById('jarCustomInputWrap').hidden = jarSourceMode !== 'custom';

    const listEl = document.getElementById('jarsListContainer');
    const totalPct = state.allocationJars.reduce((sum, j) => sum + (Number(j.percentage) || 0), 0);
    document.getElementById('openEditJarsBtn').textContent = `Edit Rules (${totalPct}%)`;

    if (state.allocationJars.length === 0) {
      listEl.innerHTML = `<div class="empty-inline-note">No allocation jars configured. Tap "Edit Rules" to create jars.</div>`;
      return;
    }

    listEl.innerHTML = state.allocationJars
      .map((jar) => {
        const shareAmount = Math.round((pool * (Number(jar.percentage) || 0)) / 100);
        const fromAcc = getAccountById(jar.fromAccountId) || state.accounts[0];
        const toAcc = getAccountById(jar.toAccountId) || state.accounts[1] || state.accounts[0];
        const routeText =
          fromAcc && toAcc ? `${escapeHTML(fromAcc.name)} &rarr; ${escapeHTML(toAcc.name)}` : 'Select accounts';

        return `
          <div class="jar-item">
            <div class="jar-item-top">
              <div class="jar-title-group">
                <span class="jar-pct-badge">${Number(jar.percentage)}%</span>
                <span class="jar-name">${escapeHTML(jar.name)}</span>
              </div>
              <span class="jar-amount mono">${formatIDR(shareAmount)}</span>
            </div>
            <div class="jar-item-bottom">
              <span>Default route: <strong>${routeText}</strong></span>
              <button
                type="button"
                class="btn btn-secondary btn-xs"
                data-record-jar="${escapeHTML(jar.id)}"
                data-jar-amount="${shareAmount}"
              >
                Record Allocation Transfer
              </button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderCategorySpending(m) {
    document.getElementById('spendingSubtitle').textContent =
      `Expense breakdown for ${formatMonthLabel(activeMonth)}`;
    document.getElementById('spendingTotalBadge').textContent = formatIDR(m.monthlyExpense);

    const container = document.getElementById('categoryBarsContainer');
    const entries = Object.entries(m.categoryTotals).sort((a, b) => b[1] - a[1]);

    if (entries.length === 0) {
      container.innerHTML = `<div class="empty-inline-note">No expenses recorded in ${escapeHTML(
        formatMonthLabel(activeMonth)
      )} yet. Tap <strong>+ New Transaction</strong> to log an entry.</div>`;
      return;
    }

    container.innerHTML = entries
      .map(([cat, total]) => {
        const pct = m.monthlyExpense > 0 ? ((total / m.monthlyExpense) * 100).toFixed(1) : '0.0';
        return `
          <div class="cat-bar-card">
            <div class="cat-bar-top">
              <span class="cat-bar-name">${escapeHTML(cat)}</span>
              <span class="mono">${formatIDR(total)} <span class="text-muted">(${pct}%)</span></span>
            </div>
            <div class="cat-bar-track">
              <div class="cat-bar-fill" style="width:${pct}%"></div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function populateFilterOptions() {
    // Months present in transactions + activeMonth
    const monthSelect = document.getElementById('filterMonthSelect');
    const prevMonthVal = monthSelect.value || 'ALL';
    const monthsSet = new Set([activeMonth, getLocalCurrentMonth()]);
    for (const tx of state.transactions) {
      if (tx.date && tx.date.length >= 7) {
        monthsSet.add(tx.date.slice(0, 7));
      }
    }
    const sortedMonths = Array.from(monthsSet).sort().reverse();
    monthSelect.innerHTML =
      `<option value="ALL">All Months</option>` +
      sortedMonths.map((ym) => `<option value="${ym}">${escapeHTML(formatMonthLabel(ym))}</option>`).join('');
    monthSelect.value = sortedMonths.includes(prevMonthVal) || prevMonthVal === 'ALL' ? prevMonthVal : 'ALL';

    // Accounts
    const accSelect = document.getElementById('filterAccountSelect');
    const prevAccVal = accSelect.value || 'ALL';
    accSelect.innerHTML =
      `<option value="ALL">All Accounts</option>` +
      state.accounts.map((a) => `<option value="${escapeHTML(a.id)}">${escapeHTML(a.name)}</option>`).join('');
    accSelect.value = state.accounts.some((a) => a.id === prevAccVal) ? prevAccVal : 'ALL';

    // Categories
    const catSelect = document.getElementById('filterCategorySelect');
    const prevCatVal = catSelect.value || 'ALL';
    const catSet = new Set(CATEGORIES);
    for (const tx of state.transactions) {
      if (tx.category) catSet.add(tx.category);
    }
    const allCats = Array.from(catSet);
    catSelect.innerHTML =
      `<option value="ALL">All Categories</option>` +
      allCats.map((c) => `<option value="${escapeHTML(c)}">${escapeHTML(c)}</option>`).join('');
    catSelect.value = allCats.includes(prevCatVal) ? prevCatVal : 'ALL';
  }

  function renderLedgerTable() {
    const searchQuery = document.getElementById('filterSearchInput').value.trim().toLowerCase();
    const monthFilter = document.getElementById('filterMonthSelect').value;
    const typeFilter = document.getElementById('filterTypeSelect').value;
    const accFilter = document.getElementById('filterAccountSelect').value;
    const catFilter = document.getElementById('filterCategorySelect').value;

    const filtered = state.transactions
      .filter((tx) => {
        if (monthFilter !== 'ALL' && (!tx.date || tx.date.slice(0, 7) !== monthFilter)) return false;
        if (typeFilter !== 'ALL' && tx.type !== typeFilter) return false;
        if (accFilter !== 'ALL' && tx.fromAccountId !== accFilter && tx.toAccountId !== accFilter) return false;
        if (catFilter !== 'ALL' && tx.category !== catFilter) return false;

        if (searchQuery) {
          const fromName = getAccountById(tx.fromAccountId)?.name || '';
          const toName = tx.toAccountId ? getAccountById(tx.toAccountId)?.name || '' : '';
          const haystack = `${tx.date} ${tx.type} ${fromName} ${toName} ${tx.category} ${tx.note || ''} ${tx.amount}`.toLowerCase();
          if (!haystack.includes(searchQuery)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.date !== b.date) return b.date.localeCompare(a.date);
        return (b.createdAt || 0) - (a.createdAt || 0);
      });

    let sumIn = 0;
    let sumOut = 0;
    let sumTr = 0;
    for (const tx of filtered) {
      const amt = Math.round(Number(tx.amount) || 0);
      if (tx.type === 'Income') sumIn += amt;
      else if (tx.type === 'Expense') sumOut += amt;
      else if (tx.type === 'Transfer') sumTr += amt;
    }

    document.getElementById('filteredIncomeSum').textContent = formatIDR(sumIn);
    document.getElementById('filteredExpenseSum').textContent = formatIDR(sumOut);
    document.getElementById('filteredTransferSum').textContent = formatIDR(sumTr);
    document.getElementById('ledgerCountBadge').textContent =
      `${filtered.length} ${filtered.length === 1 ? 'entry' : 'entries'}`;

    const tbody = document.getElementById('ledgerTableBody');
    if (filtered.length === 0) {
      const hasAny = state.transactions.length > 0;
      tbody.innerHTML = `
        <tr>
          <td colspan="6" class="empty-ledger-state">
            <strong>${hasAny ? 'No transactions match your active filters' : 'Your transaction ledger is clean & ready'}</strong>
            <span>${
              hasAny
                ? 'Try resetting the filter dropdowns or clearing your search query.'
                : 'Tap "+ Record Entry", press N on desktop, or import an Excel (.xlsx) sheet.'
            }</span>
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = filtered
      .map((tx) => {
        const fromName = escapeHTML(getAccountById(tx.fromAccountId)?.name || 'Deleted Account');
        const toName = tx.toAccountId ? escapeHTML(getAccountById(tx.toAccountId)?.name || 'Deleted Account') : '';

        let flowHtml = fromName;
        if (tx.type === 'Transfer') {
          flowHtml = `${fromName}<span class="tx-flow-arrow">&rarr;</span>${toName}`;
        }

        let amountHtml = '';
        if (tx.type === 'Expense') {
          amountHtml = `<span class="text-negative mono">-${formatIDR(tx.amount)}</span>`;
        } else if (tx.type === 'Income') {
          amountHtml = `<span class="text-positive mono">+${formatIDR(tx.amount)}</span>`;
        } else {
          amountHtml = `<span class="mono">${formatIDR(tx.amount)}</span>`;
        }

        const jarTag = tx.isJarAllocation ? `<span class="jar-mini-tag">Jar Allocation</span>` : '';
        const noteHtml = tx.note ? `<div class="tx-note-line">${escapeHTML(tx.note)}</div>` : '';

        return `
          <tr>
            <td class="mono td-date">${escapeHTML(tx.date)}</td>
            <td class="td-type"><span class="tx-type-badge tx-type-${escapeHTML(tx.type)}">${escapeHTML(tx.type)}</span></td>
            <td class="tx-flow td-flow">${flowHtml}</td>
            <td class="td-cat">
              <div class="tx-cat-line">${escapeHTML(tx.category)} ${jarTag}</div>
              ${noteHtml}
            </td>
            <td class="td-right td-amount">${amountHtml}</td>
            <td class="td-actions">
              <div class="row-actions">
                <button
                  type="button"
                  class="btn btn-xs btn-row-edit"
                  data-edit-tx="${escapeHTML(tx.id)}"
                  aria-label="Edit transaction on ${escapeHTML(tx.date)}"
                  title="Edit Transaction"
                >
                  Edit
                </button>
                <button
                  type="button"
                  class="btn btn-xs btn-row-delete"
                  data-delete-tx="${escapeHTML(tx.id)}"
                  aria-label="Delete transaction on ${escapeHTML(tx.date)}"
                  title="Delete Transaction"
                >
                  Delete
                </button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  /* ------------------------------------------------------------------------
     Modal & Toast Management
     ------------------------------------------------------------------------ */

  function syncBodyModalClass() {
    document.body.classList.toggle('modal-open', isAnyModalOpen());
  }

  function openModal(modalId) {
    const el = document.getElementById(modalId);
    if (!el) return;
    closeAllDropdowns();
    el.hidden = false;
    syncBodyModalClass();
  }

  function closeModal(modalId) {
    const el = document.getElementById(modalId);
    if (!el) return;
    el.hidden = true;
    syncBodyModalClass();
  }

  function isAnyModalOpen() {
    return Array.from(document.querySelectorAll('.modal-backdrop')).some((el) => !el.hidden);
  }

  function closeAllModals() {
    document.querySelectorAll('.modal-backdrop').forEach((el) => {
      el.hidden = true;
    });
    syncBodyModalClass();
  }

  function openConfirmDialog({ title, message, confirmText = 'Confirm', danger = true, onConfirm }) {
    document.getElementById('confirmModalTitle').textContent = title;
    document.getElementById('confirmModalMessage').textContent = message;
    const acceptBtn = document.getElementById('confirmModalAcceptBtn');
    acceptBtn.textContent = confirmText;
    acceptBtn.className = danger ? 'btn btn-danger' : 'btn btn-primary';
    confirmCallback = onConfirm;
    openModal('confirmModal');
  }

  function showToast(message, variant = 'info') {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast toast-${variant}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 4200);
  }

  function closeAllDropdowns() {
    document.querySelectorAll('.dropdown-menu').forEach((menu) => {
      menu.hidden = true;
    });
    document.querySelectorAll('[aria-haspopup="true"]').forEach((btn) => {
      btn.setAttribute('aria-expanded', 'false');
    });
  }

  /* ------------------------------------------------------------------------
     Module 3: Transaction Modal Operations (New + Balance-Safe Atomic Edit)
     ------------------------------------------------------------------------ */

  function populateTxAccountAndCategorySelects() {
    const fromSel = document.getElementById('txFromAccountSelect');
    const toSel = document.getElementById('txToAccountSelect');
    const opts = state.accounts
      .map((a) => `<option value="${escapeHTML(a.id)}">${escapeHTML(a.name)} (${formatIDR(a.balance)})</option>`)
      .join('');
    fromSel.innerHTML = opts;
    toSel.innerHTML = opts;
    if (state.accounts.length > 1) {
      toSel.selectedIndex = 1;
    }

    const catSel = document.getElementById('txCategorySelect');
    catSel.innerHTML = CATEGORIES.map((c) => `<option value="${escapeHTML(c)}">${escapeHTML(c)}</option>`).join('');
  }

  function ensureDistinctTransferToAccount() {
    const fromSel = document.getElementById('txFromAccountSelect');
    const toSel = document.getElementById('txToAccountSelect');
    if (state.accounts.length > 1 && fromSel.value && toSel.value === fromSel.value) {
      const alt = state.accounts.find((a) => a.id !== fromSel.value);
      if (alt) {
        toSel.value = alt.id;
      }
    }
  }

  function setTxModalType(type, { preserveCategory = false } = {}) {
    const resolvedType = VALID_TYPES.includes(type) ? type : 'Expense';
    document.getElementById('txTypeInput').value = resolvedType;
    document.querySelectorAll('.type-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.txType === resolvedType);
    });

    const isTransfer = resolvedType === 'Transfer';
    document.getElementById('txToAccountGroup').hidden = !isTransfer;
    document.getElementById('txJarAllocationRow').hidden = !isTransfer;

    if (isTransfer) {
      ensureDistinctTransferToAccount();
    }

    const fromLabel = document.getElementById('txFromAccountLabel');
    if (resolvedType === 'Income') {
      fromLabel.textContent = 'Deposit Into Account';
    } else {
      fromLabel.textContent = 'From Account';
    }

    if (!preserveCategory) {
      const catSel = document.getElementById('txCategorySelect');
      if (resolvedType === 'Expense') catSel.value = 'Food & Dining';
      else if (resolvedType === 'Income') catSel.value = 'Freelance Income';
      else if (resolvedType === 'Transfer') catSel.value = 'Misc';
    }
  }

  function openNewTransactionModal(prefill = {}) {
    populateTxAccountAndCategorySelects();
    document.getElementById('txFormError').hidden = true;
    document.getElementById('txEditContextBanner').hidden = true;
    document.getElementById('txEditContextSummary').textContent = '';

    document.getElementById('txIdInput').value = '';
    document.getElementById('txJarIdInput').value = prefill.jarId || '';
    document.getElementById('txModalTitle').textContent = prefill.modalTitle || 'New Transaction';
    document.getElementById('txSubmitBtn').textContent = 'Save Transaction';

    const type = prefill.type || 'Expense';
    setTxModalType(type);

    document.getElementById('txDateInput').value = prefill.date || getLocalTodayISO();
    const amtInput = document.getElementById('txAmountInput');
    amtInput.value = prefill.amount && prefill.amount > 0 ? prefill.amount : '';
    document.getElementById('txAmountPreview').textContent = formatIDR(amtInput.value || 0);

    if (prefill.fromAccountId && getAccountById(prefill.fromAccountId)) {
      document.getElementById('txFromAccountSelect').value = prefill.fromAccountId;
    }
    if (prefill.toAccountId && getAccountById(prefill.toAccountId)) {
      document.getElementById('txToAccountSelect').value = prefill.toAccountId;
    } else if (type === 'Transfer') {
      ensureDistinctTransferToAccount();
    }

    if (prefill.category && CATEGORIES.includes(prefill.category)) {
      document.getElementById('txCategorySelect').value = prefill.category;
    }
    document.getElementById('txNoteInput').value = prefill.note || '';
    document.getElementById('txIsJarAllocationCheck').checked = Boolean(prefill.isJarAllocation);

    openModal('txModal');
    if (!isTouchOrMobileViewport()) {
      setTimeout(() => amtInput.focus(), 30);
    }
  }

  function openEditTransactionModal(txId) {
    const tx = state.transactions.find((t) => t.id === txId);
    if (!tx) {
      showToast('Transaction entry could not be found.', 'error');
      return;
    }

    populateTxAccountAndCategorySelects();
    document.getElementById('txFormError').hidden = true;
    document.getElementById('txIdInput').value = tx.id;
    document.getElementById('txJarIdInput').value = tx.jarId || '';
    document.getElementById('txModalTitle').textContent = 'Edit Transaction';
    document.getElementById('txSubmitBtn').textContent = 'Update Transaction';

    // Populate From / To selects first so switching/preserving Transfer accounts is exact
    const fromSel = document.getElementById('txFromAccountSelect');
    const toSel = document.getElementById('txToAccountSelect');

    if (getAccountById(tx.fromAccountId)) {
      fromSel.value = tx.fromAccountId;
    }
    if (tx.toAccountId && getAccountById(tx.toAccountId)) {
      toSel.value = tx.toAccountId;
    } else {
      ensureDistinctTransferToAccount();
    }

    setTxModalType(tx.type, { preserveCategory: true });

    document.getElementById('txDateInput').value = tx.date;
    document.getElementById('txAmountInput').value = tx.amount;
    document.getElementById('txAmountPreview').textContent = formatIDR(tx.amount);

    const catSel = document.getElementById('txCategorySelect');
    if (tx.category && !CATEGORIES.includes(tx.category)) {
      const extraOpt = document.createElement('option');
      extraOpt.value = tx.category;
      extraOpt.textContent = tx.category;
      catSel.appendChild(extraOpt);
    }
    catSel.value = tx.category || 'Misc';

    document.getElementById('txNoteInput').value = tx.note || '';
    document.getElementById('txIsJarAllocationCheck').checked = Boolean(tx.isJarAllocation);

    // Show original snapshot banner so user has clear audit visibility while editing
    const origFromName = getAccountById(tx.fromAccountId)?.name || 'Unknown Account';
    const origToName = tx.toAccountId ? getAccountById(tx.toAccountId)?.name || 'Unknown Account' : '';
    const origRoute = tx.type === 'Transfer' ? `${origFromName} -> ${origToName}` : origFromName;
    const bannerEl = document.getElementById('txEditContextBanner');
    const summaryEl = document.getElementById('txEditContextSummary');
    summaryEl.textContent = `Original: ${tx.date} • ${tx.type} • ${formatIDR(tx.amount)} • ${origRoute} • ${tx.category}`;
    bannerEl.hidden = false;

    openModal('txModal');
  }

  function handleTxFormSubmit(e) {
    e.preventDefault();
    const errEl = document.getElementById('txFormError');
    errEl.hidden = true;

    const editingId = document.getElementById('txIdInput').value.trim();
    const type = document.getElementById('txTypeInput').value;
    const date = document.getElementById('txDateInput').value;
    const amount = Math.round(Number(document.getElementById('txAmountInput').value));
    const fromAccountId = document.getElementById('txFromAccountSelect').value;
    const toAccountId = type === 'Transfer' ? document.getElementById('txToAccountSelect').value : null;
    const category = document.getElementById('txCategorySelect').value;
    const note = document.getElementById('txNoteInput').value.trim();
    const isJarAllocation = type === 'Transfer' && document.getElementById('txIsJarAllocationCheck').checked;
    const jarId = isJarAllocation ? document.getElementById('txJarIdInput').value || null : null;

    if (!VALID_TYPES.includes(type)) {
      errEl.textContent = 'Please select a valid transaction type (Expense, Income, or Transfer).';
      errEl.hidden = false;
      return;
    }
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      errEl.textContent = 'Please select a valid date (YYYY-MM-DD).';
      errEl.hidden = false;
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      errEl.textContent = 'Amount must be a positive whole IDR number.';
      errEl.hidden = false;
      return;
    }
    if (!getAccountById(fromAccountId)) {
      errEl.textContent = 'Please select a valid account.';
      errEl.hidden = false;
      return;
    }
    if (type === 'Transfer') {
      if (!toAccountId || !getAccountById(toAccountId)) {
        errEl.textContent = 'Please select a destination account for this transfer.';
        errEl.hidden = false;
        return;
      }
      if (fromAccountId === toAccountId) {
        errEl.textContent = 'From Account and To Account must be different for internal transfers.';
        errEl.hidden = false;
        return;
      }
    }

    if (editingId) {
      const idx = state.transactions.findIndex((t) => t.id === editingId);
      if (idx === -1) {
        errEl.textContent = 'Original transaction could not be found. Cancel and refresh the ledger.';
        errEl.hidden = false;
        return;
      }

      // Atomic Rollback + Re-Apply with full balance snapshot protection
      const originalTx = state.transactions[idx];
      const balanceSnapshot = new Map(state.accounts.map((acc) => [acc.id, acc.balance]));

      try {
        // Step 1: Reverse/rollback exact financial effect of the original transaction
        applyTransactionBalanceEffect(originalTx, -1);

        // Step 2: Build updated transaction payload
        const updatedTx = {
          ...originalTx,
          date,
          type,
          fromAccountId,
          toAccountId,
          amount,
          category,
          note,
          isJarAllocation,
          jarId,
          updatedAt: Date.now()
        };

        // Step 3: Apply updated transaction effect to the new/updated account(s)
        applyTransactionBalanceEffect(updatedTx, 1);

        // Step 4: Commit updated entry into ledger
        state.transactions[idx] = updatedTx;
      } catch (err) {
        // Restore pre-edit balances if anything failed mid-flight
        for (const acc of state.accounts) {
          if (balanceSnapshot.has(acc.id)) {
            acc.balance = balanceSnapshot.get(acc.id);
          }
        }
        console.error('Transaction edit rollback error:', err);
        errEl.textContent = 'Could not update transaction safely. All account balances were left untouched.';
        errEl.hidden = false;
        return;
      }

      showToast('Transaction updated and account balances recalculated.', 'success');
    } else {
      const newTx = {
        id: generateId('tx'),
        date,
        type,
        fromAccountId,
        toAccountId,
        amount,
        category,
        note,
        isJarAllocation,
        jarId,
        createdAt: Date.now()
      };
      state.transactions.push(newTx);
      applyTransactionBalanceEffect(newTx, 1);
      showToast(`${type} of ${formatIDR(amount)} recorded.`, 'success');
    }

    // Align activeMonth so KPIs immediately reflect the month of the saved/edited entry
    activeMonth = date.slice(0, 7);

    saveState();
    closeModal('txModal');
    renderAll();
  }

  function handleDeleteTransaction(txId) {
    const tx = state.transactions.find((t) => t.id === txId);
    if (!tx) return;

    openConfirmDialog({
      title: 'Delete Transaction',
      message: `Delete this ${tx.type.toLowerCase()} of ${formatIDR(tx.amount)} (${tx.category}) on ${tx.date}? Linked account balances will be automatically reverted.`,
      confirmText: 'Delete Entry',
      danger: true,
      onConfirm: () => {
        const balanceSnapshot = new Map(state.accounts.map((acc) => [acc.id, acc.balance]));
        try {
          applyTransactionBalanceEffect(tx, -1);
          state.transactions = state.transactions.filter((t) => t.id !== txId);
          saveState();
          renderAll();
          showToast('Transaction deleted and account balance restored.', 'info');
        } catch (err) {
          for (const acc of state.accounts) {
            if (balanceSnapshot.has(acc.id)) acc.balance = balanceSnapshot.get(acc.id);
          }
          showToast('Failed to delete transaction safely.', 'error');
        }
      }
    });
  }

  /* ------------------------------------------------------------------------
     Module 2: Account & UBS Gold Modals
     ------------------------------------------------------------------------ */

  function openAddAccountModal() {
    document.getElementById('accountFormError').hidden = true;
    document.getElementById('accountModalTitle').textContent = 'Add New Account';
    document.getElementById('accIdInput').value = '';
    document.getElementById('accNameInput').value = '';
    document.getElementById('accGroupSelect').value = 'liquid';
    document.getElementById('accBalanceInput').value = '0';
    document.getElementById('accBalancePreview').textContent = formatIDR(0);
    document.getElementById('deleteAccountBtn').hidden = true;
    openModal('accountModal');
    if (!isTouchOrMobileViewport()) {
      setTimeout(() => document.getElementById('accNameInput').focus(), 30);
    }
  }

  function openEditAccountModal(accId) {
    const acc = getAccountById(accId);
    if (!acc) return;

    document.getElementById('accountFormError').hidden = true;
    document.getElementById('accountModalTitle').textContent = `Reconcile: ${acc.name}`;
    document.getElementById('accIdInput').value = acc.id;
    document.getElementById('accNameInput').value = acc.name;
    document.getElementById('accGroupSelect').value = acc.group;
    document.getElementById('accBalanceInput').value = acc.balance;
    document.getElementById('accBalancePreview').textContent = formatIDR(acc.balance);

    const hasTx = state.transactions.some((t) => t.fromAccountId === acc.id || t.toAccountId === acc.id);
    const delBtn = document.getElementById('deleteAccountBtn');
    delBtn.hidden = Boolean(acc.isSeeded || hasTx);

    openModal('accountModal');
    if (!isTouchOrMobileViewport()) {
      setTimeout(() => document.getElementById('accBalanceInput').select(), 30);
    }
  }

  function handleAccountFormSubmit(e) {
    e.preventDefault();
    const errEl = document.getElementById('accountFormError');
    errEl.hidden = true;

    const id = document.getElementById('accIdInput').value;
    const name = document.getElementById('accNameInput').value.trim();
    const group = document.getElementById('accGroupSelect').value;
    const balance = Math.round(Number(document.getElementById('accBalanceInput').value));

    if (!name) {
      errEl.textContent = 'Account name cannot be empty.';
      errEl.hidden = false;
      return;
    }
    if (!Number.isFinite(balance)) {
      errEl.textContent = 'Please enter a valid numeric IDR balance.';
      errEl.hidden = false;
      return;
    }

    const duplicate = state.accounts.find(
      (a) => a.id !== id && a.name.trim().toLowerCase() === name.toLowerCase()
    );
    if (duplicate) {
      errEl.textContent = `An account named "${duplicate.name}" already exists.`;
      errEl.hidden = false;
      return;
    }

    if (id) {
      const acc = getAccountById(id);
      if (acc) {
        acc.name = name;
        acc.group = group;
        acc.balance = balance;
        showToast(`${name} reconciled to ${formatIDR(balance)}.`, 'success');
      }
    } else {
      state.accounts.push({
        id: generateId('acc'),
        name,
        group,
        balance,
        isSeeded: false
      });
      showToast(`Account "${name}" added with ${formatIDR(balance)}.`, 'success');
    }

    saveState();
    closeModal('accountModal');
    renderAll();
  }

  function handleDeleteAccount() {
    const id = document.getElementById('accIdInput').value;
    const acc = getAccountById(id);
    if (!acc) return;

    const hasTx = state.transactions.some((t) => t.fromAccountId === acc.id || t.toAccountId === acc.id);
    if (hasTx) {
      showToast('Cannot delete an account referenced by ledger transactions.', 'error');
      return;
    }

    state.accounts = state.accounts.filter((a) => a.id !== id);
    saveState();
    closeModal('accountModal');
    renderAll();
    showToast(`Account "${acc.name}" removed.`, 'info');
  }

  function handleInlineGoldPriceUpdate() {
    const raw = Number(document.getElementById('goldMarketPriceInput').value);
    if (!Number.isFinite(raw) || raw < 0) {
      showToast('Enter a valid non-negative IDR price per gram.', 'error');
      return;
    }
    state.goldConfig.marketPricePerGram = Math.round(raw);
    saveState();
    renderAll();
    showToast(`UBS Gold market price updated to ${formatIDR(raw)} / g.`, 'success');
  }

  function openGoldHoldingsModal() {
    document.getElementById('goldGramsInput').value = state.goldConfig.grams;
    document.getElementById('goldCostBasisInput').value = state.goldConfig.costBasis;
    document.getElementById('goldModalMarketInput').value = state.goldConfig.marketPricePerGram;
    document.getElementById('goldBasisPreview').textContent = formatIDR(state.goldConfig.costBasis);
    document.getElementById('goldMarketPreview').textContent = formatIDR(state.goldConfig.marketPricePerGram);
    openModal('goldModal');
  }

  function handleGoldFormSubmit(e) {
    e.preventDefault();
    const grams = Number(document.getElementById('goldGramsInput').value);
    const costBasis = Math.round(Number(document.getElementById('goldCostBasisInput').value));
    const marketPrice = Math.round(Number(document.getElementById('goldModalMarketInput').value));

    if (
      !Number.isFinite(grams) ||
      grams < 0 ||
      !Number.isFinite(costBasis) ||
      costBasis < 0 ||
      !Number.isFinite(marketPrice) ||
      marketPrice < 0
    ) {
      showToast('Please enter valid non-negative numbers for UBS Gold.', 'error');
      return;
    }

    state.goldConfig = {
      grams,
      costBasis,
      marketPricePerGram: marketPrice
    };
    saveState();
    closeModal('goldModal');
    renderAll();
    showToast('UBS Gold holdings and valuation updated.', 'success');
  }

  /* ------------------------------------------------------------------------
     Food Allowance Settings Modal
     ------------------------------------------------------------------------ */

  function openFoodConfigModal() {
    const cfg = state.foodBudgetConfig;
    document.getElementById('foodCapInput').value = cfg.monthlyCap;
    document.getElementById('foodCapPreview').textContent = formatIDR(cfg.monthlyCap);
    document.getElementById('foodRuleModeSelect').value = cfg.ruleMode || 'category_or_accounts';

    const designated = new Set(cfg.designatedAccountIds || []);
    const checklist = document.getElementById('foodAccountsChecklist');
    checklist.innerHTML = state.accounts
      .map(
        (acc) => `
        <label class="checkbox-label">
          <input type="checkbox" name="designatedFoodAcc" value="${escapeHTML(acc.id)}" ${
          designated.has(acc.id) ? 'checked' : ''
        } />
          <span>${escapeHTML(acc.name)}</span>
        </label>
      `
      )
      .join('');

    openModal('foodConfigModal');
  }

  function handleFoodConfigSubmit(e) {
    e.preventDefault();
    const cap = Math.round(Number(document.getElementById('foodCapInput').value));
    const ruleMode = document.getElementById('foodRuleModeSelect').value;
    const checkedIds = Array.from(
      document.querySelectorAll('input[name="designatedFoodAcc"]:checked')
    ).map((el) => el.value);

    if (!Number.isFinite(cap) || cap < 0) {
      showToast('Monthly food cap must be 0 or greater.', 'error');
      return;
    }

    state.foodBudgetConfig = {
      monthlyCap: cap,
      ruleMode,
      designatedAccountIds: checkedIds
    };
    saveState();
    closeModal('foodConfigModal');
    renderAll();
    showToast('Monthly food allowance settings saved.', 'success');
  }

  /* ------------------------------------------------------------------------
     Module 4: Customizable Surplus Allocation Jars Editor
     ------------------------------------------------------------------------ */

  function buildAccountOptionsHTML(selectedId) {
    return state.accounts
      .map(
        (a) =>
          `<option value="${escapeHTML(a.id)}" ${a.id === selectedId ? 'selected' : ''}>${escapeHTML(
            a.name
          )}</option>`
      )
      .join('');
  }

  function appendJarEditorRow(jar) {
    const container = document.getElementById('jarsEditorRows');
    const row = document.createElement('div');
    row.className = 'jar-edit-row';
    row.dataset.jarId = jar.id || generateId('jar');

    const defaultFrom = jar.fromAccountId || state.accounts[0]?.id || '';
    const defaultTo = jar.toAccountId || state.accounts[1]?.id || state.accounts[0]?.id || '';

    row.innerHTML = `
      <div>
        <span class="jar-edit-col-label">Jar Name</span>
        <input type="text" class="input-control jar-name-input" value="${escapeHTML(jar.name)}" placeholder="e.g. Emergency Fund" required />
      </div>
      <div>
        <span class="jar-edit-col-label">Share (%)</span>
        <input type="number" inputmode="numeric" class="input-control mono jar-pct-input" min="0" max="100" step="1" value="${Number(jar.percentage) || 0}" required />
      </div>
      <div>
        <span class="jar-edit-col-label">From Account</span>
        <select class="select-control jar-from-select">${buildAccountOptionsHTML(defaultFrom)}</select>
      </div>
      <div>
        <span class="jar-edit-col-label">To Account</span>
        <select class="select-control jar-to-select">${buildAccountOptionsHTML(defaultTo)}</select>
      </div>
      <div>
        <span class="jar-edit-col-label">&nbsp;</span>
        <button type="button" class="btn btn-danger-ghost btn-xs remove-jar-row-btn" title="Remove Jar">&times;</button>
      </div>
    `;
    container.appendChild(row);
    updateJarsEditorTotalIndicator();
  }

  function updateJarsEditorTotalIndicator() {
    const pctInputs = document.querySelectorAll('#jarsEditorRows .jar-pct-input');
    let sum = 0;
    pctInputs.forEach((inp) => {
      sum += Number(inp.value) || 0;
    });
    const totalEl = document.getElementById('jarsPercentTotal');
    totalEl.textContent = `${sum}%`;
    totalEl.className = `mono ${sum === 100 ? 'text-positive' : 'text-negative'}`;
  }

  function openJarsEditorModal() {
    document.getElementById('jarsFormError').hidden = true;
    const container = document.getElementById('jarsEditorRows');
    container.innerHTML = '';
    for (const jar of state.allocationJars) {
      appendJarEditorRow(jar);
    }
    updateJarsEditorTotalIndicator();
    openModal('jarsModal');
  }

  function handleJarsConfigSubmit(e) {
    e.preventDefault();
    const errEl = document.getElementById('jarsFormError');
    errEl.hidden = true;

    const rows = Array.from(document.querySelectorAll('#jarsEditorRows .jar-edit-row'));
    if (rows.length === 0) {
      errEl.textContent = 'Add at least one allocation jar totaling 100%.';
      errEl.hidden = false;
      return;
    }

    const updatedJars = [];
    let totalPct = 0;

    for (const row of rows) {
      const name = row.querySelector('.jar-name-input').value.trim();
      const percentage = Math.round(Number(row.querySelector('.jar-pct-input').value) || 0);
      const fromAccountId = row.querySelector('.jar-from-select').value;
      const toAccountId = row.querySelector('.jar-to-select').value;

      if (!name) {
        errEl.textContent = 'Every jar must have a name.';
        errEl.hidden = false;
        return;
      }
      if (percentage <= 0 || percentage > 100) {
        errEl.textContent = 'Each jar percentage must be between 1% and 100%.';
        errEl.hidden = false;
        return;
      }
      if (fromAccountId === toAccountId && state.accounts.length > 1) {
        errEl.textContent = `Jar "${name}" should have different From and To accounts.`;
        errEl.hidden = false;
        return;
      }

      totalPct += percentage;
      updatedJars.push({
        id: row.dataset.jarId,
        name,
        percentage,
        fromAccountId,
        toAccountId
      });
    }

    if (totalPct !== 100) {
      errEl.textContent = `Allocation percentages currently sum to ${totalPct}%. Adjust them to equal exactly 100%.`;
      errEl.hidden = false;
      return;
    }

    state.allocationJars = updatedJars;
    saveState();
    closeModal('jarsModal');
    renderAll();
    showToast('Surplus allocation rules updated (100%).', 'success');
  }

  /* ------------------------------------------------------------------------
     Module 5: SheetJS (.xlsx) Template Generator & Importer
     ------------------------------------------------------------------------ */

  function ensureSheetJSLoaded() {
    if (typeof window.XLSX === 'undefined') {
      showToast(
        'SheetJS library is unavailable (offline mode). Connect to the internet for .xlsx features or use JSON Backup.',
        'warning'
      );
      return false;
    }
    return true;
  }

  function downloadXlsxTemplate() {
    if (!ensureSheetJSLoaded()) return;

    const XLSX = window.XLSX;
    const today = getLocalTodayISO();

    // Sheet 1: Transactions
    const txHeaders = [
      'Date (YYYY-MM-DD)',
      'Type (Expense/Income/Transfer)',
      'From Account',
      'To Account (Transfers Only)',
      'Amount (IDR)',
      'Category',
      'Description'
    ];

    const exampleRows = [
      [today, 'Expense', 'GoPay', '', 45000, 'Food & Dining', 'Ayam Bakar & Es Teh Dinner'],
      [today, 'Income', 'BCA', '', 3500000, 'Freelance Income', 'Client Frontend Sprint Milestone'],
      [today, 'Transfer', 'BCA', 'Wallet', 250000, 'Misc', 'ATM Cash Withdrawal for Pocket Money']
    ];

    const wsTransactions = XLSX.utils.aoa_to_sheet([txHeaders, ...exampleRows]);
    wsTransactions['!cols'] = [
      { wch: 20 },
      { wch: 28 },
      { wch: 22 },
      { wch: 26 },
      { wch: 16 },
      { wch: 20 },
      { wch: 38 }
    ];

    // Sheet 2: Reference_Guide
    const maxLen = Math.max(state.accounts.length, CATEGORIES.length, VALID_TYPES.length);
    const refRows = [
      ['Valid Account Names', 'Valid Categories', 'Valid Types', 'Formatting Notes']
    ];

    const notes = [
      'Dates must be YYYY-MM-DD (e.g. 2026-12-12) or standard Excel Date cells.',
      'Amount (IDR) must be a positive whole number without currency text (e.g. 45000).',
      'Leave "To Account" blank for Expense and Income rows.',
      'Fill both "From Account" and "To Account" for Transfer rows.'
    ];

    for (let i = 0; i < maxLen; i++) {
      refRows.push([
        state.accounts[i]?.name || '',
        CATEGORIES[i] || '',
        VALID_TYPES[i] || '',
        notes[i] || ''
      ]);
    }

    const wsReference = XLSX.utils.aoa_to_sheet(refRows);
    wsReference['!cols'] = [{ wch: 24 }, { wch: 22 }, { wch: 16 }, { wch: 64 }];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, wsTransactions, 'Transactions');
    XLSX.utils.book_append_sheet(wb, wsReference, 'Reference_Guide');

    XLSX.writeFile(wb, 'finance_template.xlsx');
    showToast('Downloaded finance_template.xlsx with account & category reference guide.', 'success');
  }

  function normalizeExcelDate(rawCell) {
    if (rawCell === null || rawCell === undefined || rawCell === '') return null;

    if (rawCell instanceof Date && !Number.isNaN(rawCell.getTime())) {
      const y = rawCell.getFullYear();
      const m = String(rawCell.getMonth() + 1).padStart(2, '0');
      const d = String(rawCell.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }

    // Excel serial date number
    if (typeof rawCell === 'number' && rawCell > 20000 && rawCell < 90000) {
      if (window.XLSX?.SSF?.parse_date_code) {
        const parsed = window.XLSX.SSF.parse_date_code(rawCell);
        if (parsed && parsed.y && parsed.m && parsed.d) {
          return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
        }
      }
      const utcDays = Math.floor(rawCell - 25569);
      const dt = new Date(utcDays * 86400 * 1000);
      return dt.toISOString().slice(0, 10);
    }

    const str = String(rawCell).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
      const [y, m, d] = str.split('-').map(Number);
      const check = new Date(y, m - 1, d);
      if (check.getFullYear() === y && check.getMonth() === m - 1 && check.getDate() === d) {
        return str;
      }
    }

    return null;
  }

  function parseNumericAmount(rawCell) {
    if (typeof rawCell === 'number') {
      return Number.isFinite(rawCell) ? Math.round(rawCell) : NaN;
    }
    const cleaned = String(rawCell ?? '')
      .replace(/rp/gi, '')
      .replace(/\s+/g, '')
      .replace(/\./g, '')
      .replace(/,/g, '.');
    if (!cleaned) return NaN;
    const num = Number(cleaned);
    return Number.isFinite(num) ? Math.round(num) : NaN;
  }

  function handleXlsxFileSelected(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!ensureSheetJSLoaded()) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const data = new Uint8Array(evt.target.result);
        const workbook = window.XLSX.read(data, { type: 'array', cellDates: false });
        const sheetName = workbook.SheetNames.includes('Transactions')
          ? 'Transactions'
          : workbook.SheetNames[0];

        if (!sheetName) {
          showToast('Uploaded workbook contains no sheets.', 'error');
          return;
        }

        const sheet = workbook.Sheets[sheetName];
        const rows = window.XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true });

        if (rows.length <= 1) {
          showToast('No transaction rows found in the spreadsheet.', 'warning');
          return;
        }

        validateAndPreviewXlsxRows(rows.slice(1));
      } catch (err) {
        console.error('Excel parse error:', err);
        showToast('Failed to parse .xlsx file. Verify it is a valid Excel workbook.', 'error');
      }
    };
    reader.readAsArrayBuffer(file);
  }

  function validateAndPreviewXlsxRows(dataRows) {
    pendingXlsxRows = [];

    dataRows.forEach((cols, index) => {
      const excelRowNum = index + 2;
      const isCompletelyEmpty = cols.every((c) => String(c ?? '').trim() === '');
      if (isCompletelyEmpty) return;

      const [rawDate, rawType, rawFrom, rawTo, rawAmount, rawCategory, rawDesc] = cols;
      const errors = [];

      const date = normalizeExcelDate(rawDate);
      if (!date) errors.push(`Invalid Date "${rawDate}" (use YYYY-MM-DD)`);

      const normType = VALID_TYPES.find(
        (t) => t.toLowerCase() === String(rawType ?? '').trim().toLowerCase()
      );
      if (!normType) errors.push(`Invalid Type "${rawType}"`);

      const fromAcc = findAccountByName(rawFrom);
      if (!fromAcc) errors.push(`Unknown From Account "${rawFrom}"`);

      let toAcc = null;
      if (normType === 'Transfer') {
        toAcc = findAccountByName(rawTo);
        if (!toAcc) {
          errors.push(`Unknown/Missing To Account "${rawTo}"`);
        } else if (fromAcc && toAcc.id === fromAcc.id) {
          errors.push('From and To Account cannot be identical');
        }
      }

      const amount = parseNumericAmount(rawAmount);
      if (!Number.isFinite(amount) || amount <= 0) {
        errors.push(`Invalid Amount "${rawAmount}"`);
      }

      const rawCatStr = String(rawCategory ?? '').trim();
      let matchedCat = CATEGORIES.find((c) => c.toLowerCase() === rawCatStr.toLowerCase());
      if (!matchedCat) {
        if (!rawCatStr && normType === 'Transfer') {
          matchedCat = 'Misc';
        } else {
          errors.push(`Unknown Category "${rawCatStr || '(blank)'}"`);
        }
      }

      const note = String(rawDesc ?? '').trim();

      pendingXlsxRows.push({
        excelRowNum,
        valid: errors.length === 0,
        errors,
        rawDisplay: {
          date: date || String(rawDate || '—'),
          type: normType || String(rawType || '—'),
          from: fromAcc ? fromAcc.name : String(rawFrom || '—'),
          to: normType === 'Transfer' ? (toAcc ? toAcc.name : String(rawTo || '—')) : '',
          category: matchedCat || rawCatStr || '—',
          amount: Number.isFinite(amount) && amount > 0 ? formatIDR(amount) : String(rawAmount || '—'),
          note
        },
        payload:
          errors.length === 0
            ? {
                date,
                type: normType,
                fromAccountId: fromAcc.id,
                toAccountId: normType === 'Transfer' ? toAcc.id : null,
                amount,
                category: matchedCat,
                note
              }
            : null
      });
    });

    if (pendingXlsxRows.length === 0) {
      showToast('Spreadsheet contains only blank rows.', 'warning');
      return;
    }

    const validCount = pendingXlsxRows.filter((r) => r.valid).length;
    const invalidCount = pendingXlsxRows.length - validCount;

    document.getElementById('xlsxImportStatsBar').innerHTML = `
      <span>Total Parsed: <strong class="mono">${pendingXlsxRows.length}</strong></span>
      <span>Valid Rows: <strong class="text-positive mono">${validCount}</strong></span>
      <span>Errors / Skipped: <strong class="${invalidCount > 0 ? 'text-negative' : ''} mono">${invalidCount}</strong></span>
    `;

    const tbody = document.getElementById('xlsxPreviewTableBody');
    tbody.innerHTML = pendingXlsxRows
      .map((r) => {
        const flow = r.rawDisplay.to
          ? `${escapeHTML(r.rawDisplay.from)} &rarr; ${escapeHTML(r.rawDisplay.to)}`
          : escapeHTML(r.rawDisplay.from);
        const statusBadge = r.valid
          ? `<span class="status-pill-ok">Valid</span>`
          : `<span class="status-pill-err">Error</span>`;
        const descCol = r.valid
          ? escapeHTML(r.rawDisplay.note || '—')
          : `<span class="text-negative">${escapeHTML(r.errors.join(' • '))}</span>`;

        return `
          <tr class="${r.valid ? '' : 'preview-row-invalid'}">
            <td class="mono">#${r.excelRowNum}</td>
            <td>${statusBadge}</td>
            <td class="mono">${escapeHTML(r.rawDisplay.date)}</td>
            <td>${escapeHTML(r.rawDisplay.type)}</td>
            <td>${flow}</td>
            <td>${escapeHTML(r.rawDisplay.category)}</td>
            <td class="td-right mono">${escapeHTML(r.rawDisplay.amount)}</td>
            <td>${descCol}</td>
          </tr>
        `;
      })
      .join('');

    const confirmBtn = document.getElementById('confirmXlsxImportBtn');
    confirmBtn.disabled = validCount === 0;
    confirmBtn.textContent = `Import Valid Rows (${validCount})`;

    openModal('xlsxPreviewModal');
  }

  function handleConfirmXlsxImport() {
    const validEntries = pendingXlsxRows.filter((r) => r.valid && r.payload);
    if (validEntries.length === 0) return;

    const baseNow = Date.now();
    validEntries.forEach((entry, i) => {
      const newTx = {
        id: generateId('tx'),
        ...entry.payload,
        isJarAllocation: false,
        jarId: null,
        createdAt: baseNow + i
      };
      state.transactions.push(newTx);
      applyTransactionBalanceEffect(newTx, 1);
    });

    pendingXlsxRows = [];
    saveState();
    closeModal('xlsxPreviewModal');
    renderAll();
    showToast(`Imported ${validEntries.length} transactions and updated account balances.`, 'success');
  }

  /* ------------------------------------------------------------------------
     Module 6: JSON Backup, Restore, & Default State Reset
     ------------------------------------------------------------------------ */

  function exportJsonBackup() {
    const today = getLocalTodayISO();
    const filename = `wealth_backup_${today}.json`;
    const payload = {
      exportedAt: new Date().toISOString(),
      storageKey: STORAGE_KEY,
      data: state
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`Exported ${filename}`, 'success');
  }

  function handleJsonBackupSelected(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const parsed = JSON.parse(evt.target.result);
        const candidate = parsed?.data && validateStateShape(parsed.data) ? parsed.data : parsed;

        if (!validateStateShape(candidate)) {
          showToast('Invalid JSON backup structure. Could not restore.', 'error');
          return;
        }

        openConfirmDialog({
          title: 'Restore JSON Backup',
          message: `Replace current local data with "${file.name}" (${candidate.accounts.length} accounts, ${candidate.transactions.length} transactions)?`,
          confirmText: 'Restore Backup',
          danger: false,
          onConfirm: () => {
            state = {
              ...candidate,
              updatedAt: candidate.updatedAt || new Date().toISOString()
            };
            saveState();
            renderAll();
            showToast('Full application state restored from JSON backup.', 'success');
          }
        });
      } catch (err) {
        showToast('Could not parse JSON backup file.', 'error');
      }
    };
    reader.readAsText(file);
  }

  function handleResetToDefaults() {
    openConfirmDialog({
      title: 'Reset to Initial Default State',
      message:
        'Reset all balances, UBS Gold valuation, allocation jars, and clear all transactions back to the pre-seeded initial defaults? Export a JSON backup first if you wish to keep current entries.',
      confirmText: 'Reset Everything',
      danger: true,
      onConfirm: () => {
        state = createInitialState();
        activeMonth = getLocalCurrentMonth();
        saveState();
        renderAll();
        showToast('Application reset to initial seeded defaults.', 'info');
      }
    });
  }

  /* ------------------------------------------------------------------------
     Module 7: Google Login (GIS OAuth 2.0) & Google Drive appDataFolder Sync
     ------------------------------------------------------------------------ */

  function refreshSyncStatusState() {
    if (syncRuntime.isBusy) {
      syncRuntime.status = 'Syncing...';
      return;
    }

    if (syncRuntime.errorMessage) {
      syncRuntime.status = 'Error';
      return;
    }

    if (!navigator.onLine) {
      syncRuntime.status = 'Offline / Local Only';
      syncRuntime.detail = 'Device is offline. Saving safely to local browser storage.';
      return;
    }

    if (!cloudConfig.clientId) {
      syncRuntime.status = 'Needs Config';
      syncRuntime.detail = 'Local storage active. Add a Google OAuth 2.0 Client ID to enable Drive sync.';
      return;
    }

    if (!isGoogleSessionValid()) {
      syncRuntime.status = 'Offline / Local Only';
      syncRuntime.detail = cloudConfig.lastAccountEmail
        ? `Local-only (${cloudConfig.lastAccountEmail} signed out or token expired). Sign in to sync.`
        : 'Client ID configured. Sign in with Google to sync with Drive appDataFolder.';
      return;
    }

    syncRuntime.status = 'Synced';
    if (syncRuntime.hasUnpushedChanges) {
      syncRuntime.detail = cloudConfig.autoSync
        ? 'Connected • Queuing automatic push to Google Drive...'
        : 'Connected • Local edits saved (tap Push to Drive to upload).';
    } else if (cloudConfig.lastSyncedAt) {
      syncRuntime.detail = `Connected & synced to private Google Drive (${DRIVE_STATE_FILENAME}).`;
    } else {
      syncRuntime.detail = 'Connected to Google Drive. Push or Pull to synchronize your ledger.';
    }
  }

  function setCloudError(msg) {
    syncRuntime.errorMessage = msg || '';
    syncRuntime.isBusy = false;
    refreshSyncStatusState();
    if (msg) {
      syncRuntime.detail = 'Sync encountered an issue. Local ledger remains intact.';
    }
    renderCloudSyncUI();
  }

  function clearCloudError() {
    syncRuntime.errorMessage = '';
    refreshSyncStatusState();
    renderCloudSyncUI();
  }

  function renderCloudSyncUI() {
    refreshSyncStatusState();

    // 1. Topbar Indicator Dot & Label
    const topDot = document.getElementById('topbarSyncDot');
    const topLabel = document.getElementById('topbarSyncLabel');
    const badgeEl = document.getElementById('cloudStatusBadge');
    const detailEl = document.getElementById('cloudStatusDetail');

    let dotClass = 'sync-dot-local';
    let badgeClass = 'status-local';
    let shortLabel = 'Drive Sync';

    switch (syncRuntime.status) {
      case 'Synced':
        dotClass = 'sync-dot-synced';
        badgeClass = 'status-synced';
        shortLabel = 'Synced';
        break;
      case 'Syncing...':
        dotClass = 'sync-dot-syncing';
        badgeClass = 'status-syncing';
        shortLabel = 'Syncing...';
        break;
      case 'Needs Config':
        dotClass = 'sync-dot-config';
        badgeClass = 'status-config';
        shortLabel = 'Drive Sync';
        break;
      case 'Error':
        dotClass = 'sync-dot-error';
        badgeClass = 'status-error';
        shortLabel = 'Sync Error';
        break;
      case 'Offline / Local Only':
      default:
        dotClass = 'sync-dot-local';
        badgeClass = 'status-local';
        shortLabel = 'Drive Sync';
        break;
    }

    topDot.className = `sync-dot ${dotClass}`;
    topLabel.textContent = shortLabel;

    badgeEl.textContent = syncRuntime.status;
    badgeEl.className = `sync-status-badge ${badgeClass}`;
    detailEl.textContent = syncRuntime.detail;

    // 2. Timestamps & Current Origin
    document.getElementById('cloudLastSyncedText').textContent = formatDateTimeShort(cloudConfig.lastSyncedAt);
    document.getElementById('cloudLocalModifiedText').textContent = formatDateTimeShort(state.updatedAt);

    const originText =
      window.location.protocol === 'file:' ? 'file:// (serve via localhost or GitHub Pages for OAuth)' : window.location.origin;
    document.getElementById('cloudCurrentOriginCode').textContent = originText;

    // 3. Error Box
    const errBox = document.getElementById('cloudSyncErrorBox');
    if (syncRuntime.errorMessage) {
      errBox.textContent = syncRuntime.errorMessage;
      errBox.hidden = false;
    } else {
      errBox.hidden = true;
    }

    // 4. Client ID Input & Checkboxes (don't overwrite while user is typing)
    const clientInput = document.getElementById('googleClientIdInput');
    if (document.activeElement !== clientInput) {
      clientInput.value = cloudConfig.clientId || '';
    }
    document.getElementById('cloudAutoSyncCheck').checked = Boolean(cloudConfig.autoSync);
    document.getElementById('cloudSyncOnOpenCheck').checked = Boolean(cloudConfig.syncOnOpen);

    // 5. Account Card & Action Buttons
    const signedIn = isGoogleSessionValid();
    const avatarEl = document.getElementById('googleAccountAvatar');
    const nameEl = document.getElementById('googleAccountName');
    const emailEl = document.getElementById('googleAccountEmail');
    const signInBtn = document.getElementById('googleSignInBtn');
    const signOutBtn = document.getElementById('googleSignOutBtn');
    const pushBtn = document.getElementById('pushToDriveBtn');
    const pullBtn = document.getElementById('pullFromDriveBtn');

    if (signedIn) {
      const displayName = syncRuntime.user?.name || cloudConfig.lastAccountName || 'Connected Google Account';
      const displayEmail = syncRuntime.user?.email || cloudConfig.lastAccountEmail || 'Google Drive appDataFolder authorized';
      nameEl.textContent = displayName;
      emailEl.textContent = displayEmail;

      if (syncRuntime.user?.picture) {
        avatarEl.innerHTML = `<img src="${escapeHTML(syncRuntime.user.picture)}" alt="" referrerpolicy="no-referrer" />`;
      } else {
        avatarEl.textContent = (displayName[0] || 'G').toUpperCase();
      }

      signInBtn.textContent = 'Reconnect';
      signInBtn.className = 'btn btn-secondary btn-sm';
      signOutBtn.hidden = false;
    } else {
      nameEl.textContent = 'Not Signed In';
      emailEl.textContent = cloudConfig.lastAccountEmail
        ? `Last connected: ${cloudConfig.lastAccountEmail} • Local storage active`
        : 'Local storage mode active (wonx_wealth_ledger_v1)';
      avatarEl.textContent = 'G';

      signInBtn.textContent = 'Sign in with Google';
      signInBtn.className = 'btn btn-primary btn-sm';
      signOutBtn.hidden = true;
    }

    signInBtn.disabled = syncRuntime.isBusy || !cloudConfig.clientId;
    signOutBtn.disabled = syncRuntime.isBusy;
    pushBtn.disabled = !signedIn || syncRuntime.isBusy || !navigator.onLine;
    pullBtn.disabled = !signedIn || syncRuntime.isBusy || !navigator.onLine;

    // 6. Pull Comparison Preview Card visibility
    document.getElementById('driveCompareCard').hidden = !syncRuntime.pendingRemotePull;
  }

  function openCloudSyncModal() {
    renderCloudSyncUI();
    openModal('cloudSyncModal');
  }

  function handleSaveClientId() {
    const raw = document.getElementById('googleClientIdInput').value.trim();
    if (!raw) {
      setCloudError('Please paste a valid Google OAuth 2.0 Web Client ID (ending in .apps.googleusercontent.com).');
      return;
    }
    if (!raw.includes('.apps.googleusercontent.com')) {
      setCloudError('Client ID should look like "123456789-abcdef.apps.googleusercontent.com".');
      return;
    }

    const changed = cloudConfig.clientId !== raw;
    cloudConfig.clientId = raw;
    saveCloudConfig();

    if (changed) {
      clearGoogleSession();
      syncRuntime.tokenClient = null;
      syncRuntime.tokenClientIdUsed = '';
    }

    clearCloudError();
    showToast('Google OAuth 2.0 Client ID saved locally.', 'success');
  }

  function handleClearClientId() {
    handleGoogleSignOut({ silent: true });
    cloudConfig.clientId = '';
    cloudConfig.lastSyncFileId = null;
    saveCloudConfig();
    syncRuntime.tokenClient = null;
    syncRuntime.tokenClientIdUsed = '';
    document.getElementById('googleClientIdInput').value = '';
    clearCloudError();
    showToast('Cleared Client ID. Operating in local-only mode.', 'info');
  }

  function handleCopyCurrentOrigin() {
    if (window.location.protocol === 'file:') {
      showToast('Serve the folder over http://localhost:8765 or GitHub Pages to use Google OAuth 2.0.', 'warning');
      return;
    }
    const origin = window.location.origin;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(origin).then(
        () => showToast(`Copied origin: ${origin}`, 'success'),
        () => showToast(`Origin: ${origin}`, 'info')
      );
    } else {
      showToast(`Origin: ${origin}`, 'info');
    }
  }

  async function fetchGoogleUserProfile(accessToken) {
    try {
      const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      if (!res.ok) return null;
      const info = await res.json();
      return {
        name: info.name || info.given_name || info.email || 'Google User',
        email: info.email || '',
        picture: info.picture || ''
      };
    } catch (err) {
      return null;
    }
  }

  function ensureGisTokenClient() {
    if (!window.google?.accounts?.oauth2) {
      setCloudError(
        'Google Identity Services script is unavailable (offline or blocked by browser extension). Local storage continues working normally.'
      );
      return null;
    }

    if (window.location.protocol === 'file:') {
      setCloudError(
        'Google OAuth 2.0 requires an HTTP/HTTPS origin (e.g. http://localhost:8765 or https://wonxdev.github.io). Local storage works normally on file://.'
      );
      return null;
    }

    if (!cloudConfig.clientId) {
      setCloudError('Save your Google OAuth 2.0 Web Client ID in Step 1 first.');
      return null;
    }

    if (syncRuntime.tokenClient && syncRuntime.tokenClientIdUsed === cloudConfig.clientId) {
      return syncRuntime.tokenClient;
    }

    try {
      syncRuntime.tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: cloudConfig.clientId,
        scope: GOOGLE_OAUTH_SCOPES,
        callback: handleGisTokenResponse,
        error_callback: (err) => {
          syncRuntime.isBusy = false;
          const type = err?.type || 'oauth_error';
          if (type === 'popup_closed') {
            clearCloudError();
            showToast('Google Sign-In popup closed.', 'info');
          } else if (type === 'popup_failed_to_open') {
            setCloudError('Sign-In popup was blocked by the browser. Allow popups for this site and try again.');
          } else {
            setCloudError(`Google Sign-In failed (${type}). Verify your Authorized JavaScript Origin in Google Cloud Console.`);
          }
        }
      });
      syncRuntime.tokenClientIdUsed = cloudConfig.clientId;
      return syncRuntime.tokenClient;
    } catch (err) {
      setCloudError(`Could not initialize Google OAuth client: ${err.message || err}`);
      return null;
    }
  }

  async function handleGisTokenResponse(tokenResponse) {
    if (!tokenResponse || tokenResponse.error) {
      const desc = tokenResponse?.error_description || tokenResponse?.error || 'Authorization denied';
      setCloudError(`Google OAuth error: ${desc}`);
      return;
    }

    if (
      window.google?.accounts?.oauth2?.hasGrantedAllScopes &&
      !window.google.accounts.oauth2.hasGrantedAllScopes(tokenResponse, DRIVE_APPDATA_SCOPE)
    ) {
      setCloudError(
        'Google Drive appDataFolder permission was not granted. Please sign in again and approve the Google Drive app-data checkbox.'
      );
      return;
    }

    const expiresInSec = Number(tokenResponse.expires_in) || 3599;
    syncRuntime.accessToken = tokenResponse.access_token;
    syncRuntime.expiresAt = Date.now() + expiresInSec * 1000;
    syncRuntime.errorMessage = '';
    syncRuntime.isBusy = true;
    syncRuntime.detail = 'Fetching Google account profile...';
    renderCloudSyncUI();

    const profile = await fetchGoogleUserProfile(syncRuntime.accessToken);
    if (profile) {
      syncRuntime.user = profile;
      cloudConfig.lastAccountEmail = profile.email || cloudConfig.lastAccountEmail;
      cloudConfig.lastAccountName = profile.name || cloudConfig.lastAccountName;
      saveCloudConfig();
    } else {
      syncRuntime.user = {
        name: cloudConfig.lastAccountName || 'Google Account',
        email: cloudConfig.lastAccountEmail || 'Drive appDataFolder Connected',
        picture: ''
      };
    }

    persistSessionToken();
    syncRuntime.isBusy = false;
    refreshSyncStatusState();
    renderCloudSyncUI();
    showToast(`Signed in as ${syncRuntime.user.email || syncRuntime.user.name}.`, 'success');

    if (cloudConfig.syncOnOpen && navigator.onLine) {
      await pullStateFromDrive({ autoCheckOnly: true });
    }
  }

  function handleGoogleSignInClick() {
    // Allow user to paste Client ID and directly tap Sign In without an extra click
    const typedId = document.getElementById('googleClientIdInput').value.trim();
    if (typedId && typedId !== cloudConfig.clientId) {
      if (!typedId.includes('.apps.googleusercontent.com')) {
        setCloudError('Client ID must end with ".apps.googleusercontent.com".');
        return;
      }
      cloudConfig.clientId = typedId;
      saveCloudConfig();
      syncRuntime.tokenClient = null;
    }

    if (!navigator.onLine) {
      setCloudError('You are currently offline. Connect to the internet to sign in with Google.');
      return;
    }

    const client = ensureGisTokenClient();
    if (!client) return;

    clearCloudError();
    syncRuntime.isBusy = true;
    syncRuntime.detail = 'Waiting for Google Sign-In authorization...';
    renderCloudSyncUI();

    try {
      client.requestAccessToken({ prompt: '' });
    } catch (err) {
      setCloudError(`Unable to start Google Sign-In: ${err.message || err}`);
    }
  }

  function handleGoogleSignOut({ silent = false } = {}) {
    const tokenToRevoke = syncRuntime.accessToken;
    clearGoogleSession();

    if (tokenToRevoke && window.google?.accounts?.oauth2?.revoke) {
      try {
        window.google.accounts.oauth2.revoke(tokenToRevoke, () => {});
      } catch (err) {
        // Ignore network revoke errors on sign out
      }
    }

    clearCloudError();
    if (!silent) {
      showToast('Signed out of Google Drive sync. Local ledger remains saved on this device.', 'info');
    }
  }

  async function driveApiFetch(url, options = {}) {
    if (!isGoogleSessionValid()) {
      clearGoogleSession();
      throw new Error('Google session expired. Please click "Sign in with Google" to reconnect.');
    }

    const headers = new Headers(options.headers || {});
    headers.set('Authorization', `Bearer ${syncRuntime.accessToken}`);

    const response = await fetch(url, {
      ...options,
      headers
    });

    if (response.status === 401) {
      clearGoogleSession();
      throw new Error('Google access token expired (401). Please sign in with Google again.');
    }

    if (!response.ok) {
      let apiMsg = `HTTP ${response.status}`;
      try {
        const errJson = await response.json();
        apiMsg = errJson?.error?.message || apiMsg;
      } catch (_) {
        // Fallback to status code
      }
      if (response.status === 403 && /Drive API|accessNotConfigured/i.test(apiMsg)) {
        throw new Error(
          `Google Drive API is not enabled on this Cloud project yet: ${apiMsg}. Enable "Google Drive API" in Google Cloud Console.`
        );
      }
      throw new Error(`Google Drive API error: ${apiMsg}`);
    }

    return response;
  }

  async function findRemoteDriveStateFile() {
    const q = encodeURIComponent(`name = '${DRIVE_STATE_FILENAME}' and trashed = false`);
    const url =
      `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder` +
      `&q=${q}&fields=files(id,name,modifiedTime,size)&orderBy=modifiedTime%20desc&pageSize=5`;

    const res = await driveApiFetch(url, { method: 'GET' });
    const data = await res.json();
    const files = Array.isArray(data.files) ? data.files : [];
    return files.length > 0 ? files[0] : null;
  }

  async function pushStateToDrive({ silent = false } = {}) {
    if (!isGoogleSessionValid() || !navigator.onLine) {
      if (!silent) {
        setCloudError('Sign in with Google while online before pushing to Google Drive.');
      }
      return;
    }

    if (syncRuntime.autoSyncTimer) {
      clearTimeout(syncRuntime.autoSyncTimer);
      syncRuntime.autoSyncTimer = null;
    }

    syncRuntime.isBusy = true;
    syncRuntime.errorMessage = '';
    syncRuntime.detail = 'Uploading snapshot to Google Drive appDataFolder...';
    renderCloudSyncUI();

    try {
      const existingFile = await findRemoteDriveStateFile();
      const nowISO = new Date().toISOString();
      const summary = computeStateSummary(state);

      const envelope = {
        schemaVersion: 1,
        app: 'CashLogger',
        storageKey: STORAGE_KEY,
        syncedAt: nowISO,
        localUpdatedAt: state.updatedAt || nowISO,
        summary,
        data: state
      };

      const metadata = existingFile
        ? { name: DRIVE_STATE_FILENAME, mimeType: 'application/json' }
        : { name: DRIVE_STATE_FILENAME, parents: ['appDataFolder'], mimeType: 'application/json' };

      const boundary = `cashlogger_sync_${Date.now().toString(36)}`;
      const multipartBody =
        `--${boundary}\r\n` +
        `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
        `${JSON.stringify(metadata)}\r\n` +
        `--${boundary}\r\n` +
        `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
        `${JSON.stringify(envelope)}\r\n` +
        `--${boundary}--`;

      const uploadUrl = existingFile
        ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFile.id)}?uploadType=multipart&fields=id,name,modifiedTime`
        : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime`;

      const uploadRes = await driveApiFetch(uploadUrl, {
        method: existingFile ? 'PATCH' : 'POST',
        headers: {
          'Content-Type': `multipart/related; boundary=${boundary}`
        },
        body: multipartBody
      });

      const savedMeta = await uploadRes.json();
      cloudConfig.lastSyncedAt = savedMeta.modifiedTime || nowISO;
      cloudConfig.lastSyncFileId = savedMeta.id || existingFile?.id || null;
      saveCloudConfig();

      syncRuntime.hasUnpushedChanges = false;
      syncRuntime.pendingRemotePull = null;
      syncRuntime.isBusy = false;
      refreshSyncStatusState();
      renderCloudSyncUI();

      if (!silent) {
        showToast('Pushed ledger snapshot to Google Drive (appDataFolder).', 'success');
      }
    } catch (err) {
      console.error('Drive push error:', err);
      setCloudError(err.message || 'Failed to upload snapshot to Google Drive.');
      if (!silent) {
        showToast('Google Drive push failed. Local data is safe.', 'error');
      }
    }
  }

  function scheduleAutoSyncPush() {
    if (syncRuntime.autoSyncTimer) {
      clearTimeout(syncRuntime.autoSyncTimer);
    }
    syncRuntime.autoSyncTimer = setTimeout(() => {
      syncRuntime.autoSyncTimer = null;
      if (cloudConfig.autoSync && isGoogleSessionValid() && navigator.onLine && !syncRuntime.isBusy) {
        pushStateToDrive({ silent: true });
      }
    }, AUTO_SYNC_DEBOUNCE_MS);
  }

  async function pullStateFromDrive({ autoCheckOnly = false } = {}) {
    if (!isGoogleSessionValid() || !navigator.onLine) {
      if (!autoCheckOnly) {
        setCloudError('Sign in with Google while online before pulling from Google Drive.');
      }
      return;
    }

    syncRuntime.isBusy = true;
    syncRuntime.errorMessage = '';
    syncRuntime.detail = 'Checking Google Drive appDataFolder for snapshot...';
    renderCloudSyncUI();

    try {
      const remoteFile = await findRemoteDriveStateFile();
      if (!remoteFile) {
        syncRuntime.isBusy = false;
        syncRuntime.pendingRemotePull = null;
        refreshSyncStatusState();
        syncRuntime.detail = 'Connected • No remote snapshot in Drive yet. Tap "Push to Drive" to create one.';
        renderCloudSyncUI();

        if (!autoCheckOnly) {
          showToast('No cloud backup found in Google Drive yet. Use "Push to Drive" first.', 'info');
        }
        return;
      }

      const mediaUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(remoteFile.id)}?alt=media`;
      const mediaRes = await driveApiFetch(mediaUrl, { method: 'GET' });
      const rawJson = await mediaRes.json();

      const candidate =
        rawJson?.data && validateStateShape(rawJson.data)
          ? rawJson.data
          : validateStateShape(rawJson)
            ? rawJson
            : null;

      if (!candidate) {
        throw new Error('Remote Drive file exists, but its JSON schema is invalid.');
      }

      const remoteSyncedAt = rawJson?.syncedAt || remoteFile.modifiedTime || candidate.updatedAt || null;
      const remoteMs = remoteSyncedAt ? new Date(remoteSyncedAt).getTime() : 0;
      const lastLocalSyncMs = cloudConfig.lastSyncedAt ? new Date(cloudConfig.lastSyncedAt).getTime() : 0;
      const localUpdatedMs = state.updatedAt ? new Date(state.updatedAt).getTime() : 0;

      // In autoCheckOnly mode (on sign-in / app open), only prompt if remote snapshot is newer than our last sync
      if (autoCheckOnly && lastLocalSyncMs > 0 && remoteMs <= lastLocalSyncMs + 1000) {
        syncRuntime.isBusy = false;
        refreshSyncStatusState();
        renderCloudSyncUI();
        return;
      }

      const localSummary = computeStateSummary(state);
      const remoteSummary = computeStateSummary(candidate);

      document.getElementById('cmpLocalTime').textContent = formatDateTimeShort(state.updatedAt);
      document.getElementById('cmpLocalAccounts').textContent = String(localSummary.accountsCount);
      document.getElementById('cmpLocalTxCount').textContent = String(localSummary.transactionsCount);
      document.getElementById('cmpLocalNetWorth').textContent = formatIDR(localSummary.netWorth);

      document.getElementById('cmpRemoteTime').textContent = formatDateTimeShort(remoteSyncedAt);
      document.getElementById('cmpRemoteAccounts').textContent = String(remoteSummary.accountsCount);
      document.getElementById('cmpRemoteTxCount').textContent = String(remoteSummary.transactionsCount);
      document.getElementById('cmpRemoteNetWorth').textContent = formatIDR(remoteSummary.netWorth);

      const recEl = document.getElementById('cmpRecommendationText');
      if (remoteMs > localUpdatedMs) {
        recEl.textContent = 'Google Drive snapshot is newer than this device. Confirm below to apply it.';
      } else if (remoteMs < localUpdatedMs) {
        recEl.textContent =
          'Heads up: Your local data has a newer timestamp than Drive. Applying Drive state will overwrite unpushed local edits.';
      } else {
        recEl.textContent = 'Timestamps match. Review counts and net worth before applying.';
      }

      syncRuntime.pendingRemotePull = {
        data: candidate,
        syncedAt: remoteFile.modifiedTime || remoteSyncedAt || new Date().toISOString(),
        fileId: remoteFile.id
      };

      syncRuntime.isBusy = false;
      refreshSyncStatusState();
      renderCloudSyncUI();

      if (document.getElementById('cloudSyncModal').hidden) {
        openCloudSyncModal();
        showToast('Newer Google Drive snapshot found. Review comparison to restore.', 'info');
      }
    } catch (err) {
      console.error('Drive pull error:', err);
      setCloudError(err.message || 'Failed to download snapshot from Google Drive.');
      if (!autoCheckOnly) {
        showToast('Google Drive pull failed. Local data is safe.', 'error');
      }
    }
  }

  function applyPendingRemotePull() {
    const pending = syncRuntime.pendingRemotePull;
    if (!pending || !validateStateShape(pending.data)) return;

    state = {
      ...pending.data,
      updatedAt: pending.data.updatedAt || pending.syncedAt || new Date().toISOString()
    };

    cloudConfig.lastSyncedAt = pending.syncedAt || new Date().toISOString();
    cloudConfig.lastSyncFileId = pending.fileId || cloudConfig.lastSyncFileId;
    saveCloudConfig();

    syncRuntime.pendingRemotePull = null;
    syncRuntime.hasUnpushedChanges = false;
    clearCloudError();

    saveState({ triggerAutoSync: false, markModified: false });
    renderAll();
    showToast('Restored ledger state from Google Drive.', 'success');
  }

  function cancelPendingRemotePull() {
    syncRuntime.pendingRemotePull = null;
    renderCloudSyncUI();
  }

  /* ------------------------------------------------------------------------
     Event Wiring & Keyboard Shortcuts
     ------------------------------------------------------------------------ */

  function bindEvents() {
    // Active Month Picker
    document.getElementById('activeMonthInput').addEventListener('change', (e) => {
      if (e.target.value) {
        activeMonth = e.target.value;
        renderAll();
      }
    });
    document.getElementById('prevMonthBtn').addEventListener('click', () => {
      activeMonth = shiftYearMonth(activeMonth, -1);
      renderAll();
    });
    document.getElementById('nextMonthBtn').addEventListener('click', () => {
      activeMonth = shiftYearMonth(activeMonth, 1);
      renderAll();
    });
    document.getElementById('currentMonthBtn').addEventListener('click', () => {
      activeMonth = getLocalCurrentMonth();
      renderAll();
    });

    // Dropdown Toggles
    const setupDropdown = (btnId, menuId) => {
      const btn = document.getElementById(btnId);
      const menu = document.getElementById(menuId);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = menu.hidden;
        closeAllDropdowns();
        menu.hidden = !willOpen;
        btn.setAttribute('aria-expanded', String(willOpen));
      });
    };
    setupDropdown('xlsxMenuBtn', 'xlsxDropdown');
    setupDropdown('backupMenuBtn', 'backupDropdown');

    document.addEventListener('click', () => {
      closeAllDropdowns();
    });

    // Topbar, Ledger & Mobile FAB New Transaction triggers
    document.getElementById('openNewTxBtn').addEventListener('click', () => openNewTransactionModal());
    document.getElementById('ledgerNewTxBtn').addEventListener('click', () => openNewTransactionModal());
    document.getElementById('mobileFabNewTxBtn').addEventListener('click', () => openNewTransactionModal());

    // Transaction Modal Events
    document.querySelectorAll('.type-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const isEditing = Boolean(document.getElementById('txIdInput').value);
        setTxModalType(btn.dataset.txType, { preserveCategory: isEditing });
      });
    });
    document.getElementById('txFromAccountSelect').addEventListener('change', () => {
      if (document.getElementById('txTypeInput').value === 'Transfer') {
        ensureDistinctTransferToAccount();
      }
    });
    document.getElementById('txAmountInput').addEventListener('input', (e) => {
      document.getElementById('txAmountPreview').textContent = formatIDR(e.target.value || 0);
    });
    document.getElementById('txForm').addEventListener('submit', handleTxFormSubmit);

    // Account & Gold Events
    document.getElementById('openAddAccountBtn').addEventListener('click', openAddAccountModal);
    document.getElementById('accBalanceInput').addEventListener('input', (e) => {
      document.getElementById('accBalancePreview').textContent = formatIDR(e.target.value || 0);
    });
    document.getElementById('accountForm').addEventListener('submit', handleAccountFormSubmit);
    document.getElementById('deleteAccountBtn').addEventListener('click', handleDeleteAccount);

    document.getElementById('applyGoldPriceBtn').addEventListener('click', handleInlineGoldPriceUpdate);
    document.getElementById('goldMarketPriceInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleInlineGoldPriceUpdate();
      }
    });
    document.getElementById('openGoldHoldingsModalBtn').addEventListener('click', openGoldHoldingsModal);
    document.getElementById('goldCostBasisInput').addEventListener('input', (e) => {
      document.getElementById('goldBasisPreview').textContent = formatIDR(e.target.value || 0);
    });
    document.getElementById('goldModalMarketInput').addEventListener('input', (e) => {
      document.getElementById('goldMarketPreview').textContent = formatIDR(e.target.value || 0);
    });
    document.getElementById('goldForm').addEventListener('submit', handleGoldFormSubmit);

    // Food Allowance Config Events
    document.getElementById('openFoodConfigBtn').addEventListener('click', openFoodConfigModal);
    document.getElementById('foodCapInput').addEventListener('input', (e) => {
      document.getElementById('foodCapPreview').textContent = formatIDR(e.target.value || 0);
    });
    document.getElementById('foodConfigForm').addEventListener('submit', handleFoodConfigSubmit);

    // Surplus Allocation Jars Events
    document.getElementById('jarModeSurplusBtn').addEventListener('click', () => {
      jarSourceMode = 'surplus';
      document.getElementById('jarModeSurplusBtn').classList.add('active');
      document.getElementById('jarModeCustomBtn').classList.remove('active');
      renderAllocationJars(computeMetrics());
    });
    document.getElementById('jarModeCustomBtn').addEventListener('click', () => {
      jarSourceMode = 'custom';
      document.getElementById('jarModeCustomBtn').classList.add('active');
      document.getElementById('jarModeSurplusBtn').classList.remove('active');
      renderAllocationJars(computeMetrics());
    });
    document.getElementById('jarCustomAmountInput').addEventListener('input', () => {
      renderAllocationJars(computeMetrics());
    });

    document.getElementById('openEditJarsBtn').addEventListener('click', openJarsEditorModal);
    document.getElementById('addJarRowBtn').addEventListener('click', () => {
      appendJarEditorRow({
        id: generateId('jar'),
        name: '',
        percentage: 10,
        fromAccountId: state.accounts[0]?.id,
        toAccountId: state.accounts[1]?.id || state.accounts[0]?.id
      });
    });
    document.getElementById('jarsEditorRows').addEventListener('input', (e) => {
      if (e.target.classList.contains('jar-pct-input')) {
        updateJarsEditorTotalIndicator();
      }
    });
    document.getElementById('jarsEditorRows').addEventListener('click', (e) => {
      const removeBtn = e.target.closest('.remove-jar-row-btn');
      if (removeBtn) {
        removeBtn.closest('.jar-edit-row')?.remove();
        updateJarsEditorTotalIndicator();
      }
    });
    document.getElementById('jarsConfigForm').addEventListener('submit', handleJarsConfigSubmit);

    // Google Login & Google Drive Cloud Sync Events
    document.getElementById('openCloudSyncBtn').addEventListener('click', openCloudSyncModal);
    document.getElementById('dropdownCloudSyncBtn').addEventListener('click', openCloudSyncModal);
    document.getElementById('copyOriginBtn').addEventListener('click', handleCopyCurrentOrigin);
    document.getElementById('saveClientIdBtn').addEventListener('click', handleSaveClientId);
    document.getElementById('clearClientIdBtn').addEventListener('click', handleClearClientId);
    document.getElementById('googleSignInBtn').addEventListener('click', handleGoogleSignInClick);
    document.getElementById('googleSignOutBtn').addEventListener('click', () => handleGoogleSignOut());
    document.getElementById('pushToDriveBtn').addEventListener('click', () => pushStateToDrive({ silent: false }));
    document.getElementById('pullFromDriveBtn').addEventListener('click', () => pullStateFromDrive({ autoCheckOnly: false }));
    document.getElementById('confirmApplyPullBtn').addEventListener('click', applyPendingRemotePull);
    document.getElementById('cancelPullCompareBtn').addEventListener('click', cancelPendingRemotePull);

    document.getElementById('cloudAutoSyncCheck').addEventListener('change', (e) => {
      cloudConfig.autoSync = e.target.checked;
      saveCloudConfig();
      renderCloudSyncUI();
      if (cloudConfig.autoSync && syncRuntime.hasUnpushedChanges && isGoogleSessionValid() && navigator.onLine) {
        scheduleAutoSyncPush();
      }
    });

    document.getElementById('cloudSyncOnOpenCheck').addEventListener('change', (e) => {
      cloudConfig.syncOnOpen = e.target.checked;
      saveCloudConfig();
      renderCloudSyncUI();
    });

    window.addEventListener('online', () => {
      clearCloudError();
      if (cloudConfig.autoSync && syncRuntime.hasUnpushedChanges && isGoogleSessionValid()) {
        scheduleAutoSyncPush();
      }
    });

    window.addEventListener('offline', () => {
      refreshSyncStatusState();
      renderCloudSyncUI();
    });

    // Delegated Clicks (Account Reconcile, Jar 1-Click Transfer, Ledger Edit/Delete, Modal Close)
    document.addEventListener('click', (e) => {
      const editAccBtn = e.target.closest('[data-edit-account]');
      if (editAccBtn) {
        openEditAccountModal(editAccBtn.dataset.editAccount);
        return;
      }

      const recordJarBtn = e.target.closest('[data-record-jar]');
      if (recordJarBtn) {
        const jar = state.allocationJars.find((j) => j.id === recordJarBtn.dataset.recordJar);
        if (!jar) return;
        const suggestedAmount = Math.round(Number(recordJarBtn.dataset.jarAmount) || 0);
        openNewTransactionModal({
          modalTitle: `Allocate Surplus: ${jar.name}`,
          type: 'Transfer',
          date: getLocalTodayISO(),
          amount: suggestedAmount > 0 ? suggestedAmount : '',
          fromAccountId: jar.fromAccountId,
          toAccountId: jar.toAccountId,
          category: 'Investment',
          note: `Surplus Allocation -> ${jar.name} (${jar.percentage}%)`,
          isJarAllocation: true,
          jarId: jar.id
        });
        return;
      }

      const editTxBtn = e.target.closest('[data-edit-tx]');
      if (editTxBtn) {
        openEditTransactionModal(editTxBtn.dataset.editTx);
        return;
      }

      const delTxBtn = e.target.closest('[data-delete-tx]');
      if (delTxBtn) {
        handleDeleteTransaction(delTxBtn.dataset.deleteTx);
        return;
      }

      const closeBtn = e.target.closest('[data-close-modal]');
      if (closeBtn) {
        closeModal(closeBtn.dataset.closeModal);
        return;
      }

      // Click outside modal card closes backdrop cleanly without mutating state
      if (e.target.classList.contains('modal-backdrop')) {
        e.target.hidden = true;
        syncBodyModalClass();
      }
    });

    // Ledger Filters
    ['filterSearchInput', 'filterMonthSelect', 'filterTypeSelect', 'filterAccountSelect', 'filterCategorySelect'].forEach(
      (id) => {
        const el = document.getElementById(id);
        el.addEventListener(id === 'filterSearchInput' ? 'input' : 'change', renderLedgerTable);
      }
    );
    document.getElementById('clearFiltersBtn').addEventListener('click', () => {
      document.getElementById('filterSearchInput').value = '';
      document.getElementById('filterMonthSelect').value = 'ALL';
      document.getElementById('filterTypeSelect').value = 'ALL';
      document.getElementById('filterAccountSelect').value = 'ALL';
      document.getElementById('filterCategorySelect').value = 'ALL';
      renderLedgerTable();
    });

    // Excel (.xlsx) Template & Import
    document.getElementById('downloadTemplateBtn').addEventListener('click', downloadXlsxTemplate);
    document.getElementById('triggerImportXlsxBtn').addEventListener('click', () => {
      if (!ensureSheetJSLoaded()) return;
      document.getElementById('xlsxFileInput').click();
    });
    document.getElementById('xlsxFileInput').addEventListener('change', handleXlsxFileSelected);
    document.getElementById('confirmXlsxImportBtn').addEventListener('click', handleConfirmXlsxImport);

    // JSON Backup & Reset
    document.getElementById('exportJsonBtn').addEventListener('click', exportJsonBackup);
    document.getElementById('triggerImportJsonBtn').addEventListener('click', () => {
      document.getElementById('jsonFileInput').click();
    });
    document.getElementById('jsonFileInput').addEventListener('change', handleJsonBackupSelected);
    document.getElementById('resetStateBtn').addEventListener('click', handleResetToDefaults);

    // Confirm Modal Accept
    document.getElementById('confirmModalAcceptBtn').addEventListener('click', () => {
      const fn = confirmCallback;
      confirmCallback = null;
      closeModal('confirmModal');
      if (typeof fn === 'function') fn();
    });

    // Global Keyboard Shortcuts: 'N' for New Transaction, 'Escape' to close modal
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeAllDropdowns();
        if (isAnyModalOpen()) {
          closeAllModals();
        }
        return;
      }

      if ((e.key === 'n' || e.key === 'N') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const tag = document.activeElement?.tagName;
        const isEditable =
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          document.activeElement?.isContentEditable;
        if (!isEditable && !isAnyModalOpen()) {
          e.preventDefault();
          openNewTransactionModal();
        }
      }
    });
  }

  /* ------------------------------------------------------------------------
     Bootstrap
     ------------------------------------------------------------------------ */

  document.addEventListener('DOMContentLoaded', () => {
    loadSessionToken();
    bindEvents();
    renderAll();

    if (cloudConfig.syncOnOpen && isGoogleSessionValid() && navigator.onLine) {
      pullStateFromDrive({ autoCheckOnly: true });
    }
  });
})();
