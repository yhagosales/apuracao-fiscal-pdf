(() => {
  "use strict";

  const STORAGE_KEY = "apuranf_filter_rules_v1";

  // Configura worker do PDF.js via CDN
  if (window.pdfjsLib) {
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  }

  // Estado global da aplicação (100% em memória)
  const state = {
    invoices: [], // Lista de notas processadas
    items: [], // Lista achatada de todos os itens extraídos
    rules: {
      descAllow: "",
      codeAllow: "",
      combineMode: "OR",
      blocklist: "",
    },
    activeTab: "items", // "items" | "invoices"
    statusFilter: "all", // "all" | "approved" | "rejected"
    searchQuery: "",
    currentPage: 1,
    pageSize: 100,
    isProcessing: false,
  };

  // Referências de DOM
  const dom = {
    dropZone: document.getElementById("dropZone"),
    fileInput: document.getElementById("fileInput"),
    progressWrapper: document.getElementById("progressWrapper"),
    progressText: document.getElementById("progressText"),
    progressPercent: document.getElementById("progressPercent"),
    progressFill: document.getElementById("progressFill"),
    progressFilename: document.getElementById("progressFilename"),

    ruleDescAllow: document.getElementById("ruleDescAllow"),
    ruleCodeAllow: document.getElementById("ruleCodeAllow"),
    ruleCombineMode: document.getElementById("ruleCombineMode"),
    ruleBlocklist: document.getElementById("ruleBlocklist"),
    rulesSummaryBanner: document.getElementById("rulesSummaryBanner"),

    btnLoadExample: document.getElementById("btnLoadExample"),
    btnExportXlsx: document.getElementById("btnExportXlsx"),
    btnClearFiles: document.getElementById("btnClearFiles"),
    btnResetRules: document.getElementById("btnResetRules"),
    btnResetManual: document.getElementById("btnResetManual"),
    manualOverrideCount: document.getElementById("manualOverrideCount"),

    alertsContainer: document.getElementById("alertsContainer"),
    toastContainer: document.getElementById("toastContainer"),

    kpiPdfsCount: document.getElementById("kpiPdfsCount"),
    kpiPdfsSub: document.getElementById("kpiPdfsSub"),
    kpiApprovedCount: document.getElementById("kpiApprovedCount"),
    kpiApprovedSub: document.getElementById("kpiApprovedSub"),
    kpiRejectedCount: document.getElementById("kpiRejectedCount"),
    kpiRejectedSub: document.getElementById("kpiRejectedSub"),
    kpiApprovedTotal: document.getElementById("kpiApprovedTotal"),
    kpiApprovedPercent: document.getElementById("kpiApprovedPercent"),
    kpiRejectedTotal: document.getElementById("kpiRejectedTotal"),
    kpiRejectedPercent: document.getElementById("kpiRejectedPercent"),

    tabByItem: document.getElementById("tabByItem"),
    tabByInvoice: document.getElementById("tabByInvoice"),
    badgeItemsCount: document.getElementById("badgeItemsCount"),
    badgeInvoicesCount: document.getElementById("badgeInvoicesCount"),
    panelItems: document.getElementById("panelItems"),
    panelInvoices: document.getElementById("panelInvoices"),
    itemsTableBody: document.getElementById("itemsTableBody"),
    invoicesTableBody: document.getElementById("invoicesTableBody"),

    tableSearch: document.getElementById("tableSearch"),
    statusFilterGroup: document.getElementById("statusFilterGroup"),

    paginationBar: document.getElementById("paginationBar"),
    paginationInfo: document.getElementById("paginationInfo"),
    pageSizeSelect: document.getElementById("pageSizeSelect"),
    btnPrevPage: document.getElementById("btnPrevPage"),
    btnNextPage: document.getElementById("btnNextPage"),
    pageNumberText: document.getElementById("pageNumberText"),

    debugModal: document.getElementById("debugModal"),
    debugModalTitle: document.getElementById("debugModalTitle"),
    debugModalSubtitle: document.getElementById("debugModalSubtitle"),
    debugModalContent: document.getElementById("debugModalContent"),
    btnCloseDebugModal: document.getElementById("btnCloseDebugModal"),
    btnCopyDebugText: document.getElementById("btnCopyDebugText"),
  };

  /* ==========================================================================
   * Utilitários de Texto, Moeda e Formatação
   * ========================================================================== */

  function normalizeText(str) {
    if (!str) return "";
    return String(str)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  }

  function onlyDigits(str) {
    return String(str || "").replace(/\D/g, "");
  }

  const MONEY_GLOBAL_RX =
    /(?:R\$\s*)?(?<![\d.,])(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2}|\d{1,3}(?:,\d{3})*\.\d{2}|\d+\.\d{2})(?![\d.,])/g;
  const DECIMAL_GLOBAL_RX =
    /(?<![\d.,])(\d{1,3}(?:\.\d{3})*,\d{2,4}|\d+,\d{2,4}|\d{1,3}(?:,\d{3})*\.\d{2,4}|\d+\.\d{2,4})(?![\d.,])/g;
  const SINGLE_MONEY_TOKEN_RX =
    /^(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2}|\d{1,3}(?:,\d{3})*\.\d{2}|\d+\.\d{2})$/;

  function hasMoneyInText(str) {
    return /(?<![\d.,])\d+(?:[.,]\d{3})*[.,]\d{2}(?![\d.,])/.test(str || "");
  }

  function parsePtBrNumber(str) {
    if (typeof str === "number") return Number.isFinite(str) ? str : 0;
    if (!str) return 0;
    const raw = String(str).replace(/[^\d.,-]/g, "");
    if (!raw) return 0;

    const lastComma = raw.lastIndexOf(",");
    const lastDot = raw.lastIndexOf(".");

    let normalized;
    if (lastComma !== -1 && lastDot !== -1) {
      normalized =
        lastComma > lastDot
          ? raw.replace(/\./g, "").replace(",", ".")
          : raw.replace(/,/g, "");
    } else if (lastComma !== -1) {
      normalized = raw.replace(",", ".");
    } else if (lastDot !== -1) {
      const afterDot = raw.slice(lastDot + 1);
      normalized = afterDot.length <= 4 ? raw.replace(/\.(?=.*\.)/g, "") : raw.replace(/\./g, "");
    } else {
      normalized = raw;
    }

    const num = parseFloat(normalized);
    return Number.isFinite(num) ? num : 0;
  }

  function formatBRL(value) {
    const num = Number(value) || 0;
    return num.toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
    });
  }

  function formatNumber(value, decimals = 2) {
    if (value === null || value === undefined || Number.isNaN(value)) return "—";
    return Number(value).toLocaleString("pt-BR", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }

  function formatNCM(ncmDigits) {
    if (!ncmDigits) return "—";
    if (ncmDigits.length === 8) {
      return `${ncmDigits.slice(0, 4)}.${ncmDigits.slice(4, 6)}.${ncmDigits.slice(6, 8)}`;
    }
    return ncmDigits;
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showToast(message, type = "info") {
    const el = document.createElement("div");
    el.className = `toast ${type === "success" ? "toast-success" : type === "warn" ? "toast-warn" : ""}`;
    el.textContent = message;
    dom.toastContainer.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 4500);
  }

  function splitTokens(raw) {
    return String(raw || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }

  /* ==========================================================================
   * Persistência e Regras de Filtro
   * ========================================================================== */

  function loadRulesFromStorage() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        state.rules = {
          descAllow: parsed.descAllow || "",
          codeAllow: parsed.codeAllow || "",
          combineMode: parsed.combineMode === "AND" ? "AND" : "OR",
          blocklist: parsed.blocklist || "",
        };
      }
    } catch (err) {
      console.warn("Não foi possível ler regras do localStorage:", err);
    }
    syncRulesToInputs();
  }

  function saveRulesToStorage() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.rules));
    } catch (err) {
      console.warn("Não foi possível salvar regras no localStorage:", err);
    }
  }

  function syncRulesToInputs() {
    dom.ruleDescAllow.value = state.rules.descAllow;
    dom.ruleCodeAllow.value = state.rules.codeAllow;
    dom.ruleCombineMode.value = state.rules.combineMode;
    dom.ruleBlocklist.value = state.rules.blocklist;
    updateRulesSummaryBanner();
  }

  function hasAnyFilterActive() {
    return (
      splitTokens(state.rules.descAllow).length > 0 ||
      splitTokens(state.rules.codeAllow).length > 0 ||
      splitTokens(state.rules.blocklist).length > 0
    );
  }

  function updateRulesSummaryBanner() {
    const descTokens = splitTokens(state.rules.descAllow);
    const codeTokens = splitTokens(state.rules.codeAllow);
    const blockTokens = splitTokens(state.rules.blocklist);

    if (!descTokens.length && !codeTokens.length && !blockTokens.length) {
      dom.rulesSummaryBanner.className = "rules-status-bar";
      dom.rulesSummaryBanner.textContent =
        "Nenhum filtro ativo — todos os itens extraídos serão aprovados (ideal para conferir o total da nota).";
      return;
    }

    const parts = [];
    if (descTokens.length) parts.push(`Descrição: ${descTokens.length} termo(s)`);
    if (codeTokens.length) parts.push(`NCM/CFOP: ${codeTokens.length} código(s)`);
    if (descTokens.length && codeTokens.length) {
      parts.push(`Combinação: ${state.rules.combineMode === "AND" ? "AMBAS (E)" : "QUALQUER UMA (OU)"}`);
    }
    if (blockTokens.length) parts.push(`Bloqueio: ${blockTokens.length} exceção(ões)`);

    dom.rulesSummaryBanner.className = "rules-status-bar active";
    dom.rulesSummaryBanner.textContent = `Filtro ativo — ${parts.join(" • ")}`;
  }

  /**
   * Avalia um único item contra as regras configuradas.
   * Ordem: Lista de Bloqueio -> Regras de Permissão (Descrição / NCM / CFOP).
   */
  function evaluateItemByRules(item, rules) {
    const blockTokens = splitTokens(rules.blocklist);
    const descNorm = normalizeText(item.description);
    const ncmDigits = item.ncmDigits || "";
    const cfopDigits = item.cfopDigits || "";

    // 1. Lista de Bloqueio (Exceções têm prioridade absoluta)
    for (const rawTok of blockTokens) {
      const tokNorm = normalizeText(rawTok);
      const tokDigits = onlyDigits(rawTok);
      const isPureCode = tokDigits.length > 0 && /^[\d.\-\s]+$/.test(rawTok);

      if (isPureCode) {
        if (
          (ncmDigits && ncmDigits.startsWith(tokDigits)) ||
          (cfopDigits && cfopDigits.startsWith(tokDigits))
        ) {
          return {
            approved: false,
            reason: `Bloqueado (código ${rawTok})`,
          };
        }
      } else if (tokNorm && descNorm.includes(tokNorm)) {
        return {
          approved: false,
          reason: `Bloqueado (termo "${rawTok}")`,
        };
      }
    }

    const descTokens = splitTokens(rules.descAllow).map((t) => ({
      raw: t,
      norm: normalizeText(t),
    }));
    const codeTokens = splitTokens(rules.codeAllow)
      .map((c) => ({ raw: c, digits: onlyDigits(c) }))
      .filter((c) => c.digits.length > 0);

    const hasDescRule = descTokens.length > 0;
    const hasCodeRule = codeTokens.length > 0;

    // 2. Sem regras de permissão: aprova todos (exceto bloqueados acima)
    if (!hasDescRule && !hasCodeRule) {
      return {
        approved: true,
        reason: "Sem filtro de restrição",
      };
    }

    const matchedDesc = descTokens.find((t) => t.norm && descNorm.includes(t.norm));
    const matchedCode = codeTokens.find(
      (c) =>
        (ncmDigits && ncmDigits.startsWith(c.digits)) ||
        (cfopDigits && cfopDigits.startsWith(c.digits))
    );

    if (hasDescRule && hasCodeRule) {
      if (rules.combineMode === "AND") {
        if (matchedDesc && matchedCode) {
          return {
            approved: true,
            reason: `Descrição ("${matchedDesc.raw}") + Código (${matchedCode.raw})`,
          };
        }
        return {
          approved: false,
          reason: !matchedDesc
            ? "Descrição fora dos termos (regra E)"
            : "NCM/CFOP fora dos códigos (regra E)",
        };
      }

      // Modo OR
      if (matchedDesc && matchedCode) {
        return {
          approved: true,
          reason: `Descrição ("${matchedDesc.raw}") e Código (${matchedCode.raw})`,
        };
      }
      if (matchedDesc) {
        return {
          approved: true,
          reason: `Descrição: "${matchedDesc.raw}"`,
        };
      }
      if (matchedCode) {
        return {
          approved: true,
          reason: `Código fiscal: ${matchedCode.raw}`,
        };
      }
      return {
        approved: false,
        reason: "Fora dos termos e códigos permitidos",
      };
    }

    if (hasDescRule) {
      return matchedDesc
        ? { approved: true, reason: `Descrição: "${matchedDesc.raw}"` }
        : { approved: false, reason: "Descrição fora dos termos permitidos" };
    }

    return matchedCode
      ? { approved: true, reason: `Código fiscal: ${matchedCode.raw}` }
      : { approved: false, reason: "NCM/CFOP fora dos códigos permitidos" };
  }

  function reevaluateAllItems() {
    for (const item of state.items) {
      const ruleEval = evaluateItemByRules(item, state.rules);
      item.ruleApproved = ruleEval.approved;
      item.ruleReason = ruleEval.reason;

      if (item.manualOverride !== null) {
        item.approved = item.manualOverride;
        item.reason =
          item.manualOverride !== ruleEval.approved
            ? `Ajuste manual (${item.manualOverride ? "incluído" : "excluído"})`
            : ruleEval.reason;
      } else {
        item.approved = ruleEval.approved;
        item.reason = ruleEval.reason;
      }
    }

    // Recalcula agregados por nota
    const byInvoice = new Map();
    for (const inv of state.invoices) {
      inv.approvedCount = 0;
      inv.rejectedCount = 0;
      inv.approvedTotal = 0;
      inv.rejectedTotal = 0;
      inv.extractedTotal = 0;
      byInvoice.set(inv.id, inv);
    }

    for (const item of state.items) {
      const inv = byInvoice.get(item.invoiceId);
      if (!inv) continue;
      inv.extractedTotal += item.totalValue;
      if (item.approved) {
        inv.approvedCount += 1;
        inv.approvedTotal += item.totalValue;
      } else {
        inv.rejectedCount += 1;
        inv.rejectedTotal += item.totalValue;
      }
    }

    const noFilter = !hasAnyFilterActive();
    for (const inv of state.invoices) {
      inv.hasDivergence =
        noFilter &&
        !inv.isScanned &&
        inv.headerTotal !== null &&
        Math.abs(inv.extractedTotal - inv.headerTotal) > 0.05;
    }
  }

  /* ==========================================================================
   * Motor de Extração de PDF (PDF.js com reconstrução por coordenadas Y/X)
   * ========================================================================== */

  function joinTokensSmart(tokens) {
    let out = "";
    for (let i = 0; i < tokens.length; i++) {
      const curr = tokens[i];
      if (i === 0) {
        out += curr.str;
        continue;
      }
      const prev = tokens[i - 1];
      const gap = curr.x - (prev.x + prev.w);
      const spaceThreshold = Math.max(1.2, (curr.fontSize || 9) * 0.16);
      const needsSpace =
        prev.w > 0 ? gap > spaceThreshold : gap > 4 && !/^[,.;:)\]]/.test(curr.str);
      out += (needsSpace ? " " : "") + curr.str;
    }
    return out
      .replace(/(\d)\s*([.,])\s*(\d{2,4})\b/g, "$1$2$3")
      .replace(/\s+/g, " ")
      .trim();
  }

  /**
   * Agrupa itens de texto do PDF.js por coordenada Y visual (considerando rotação de página)
   * e ordena os tokens da esquerda para a direita.
   */
  function buildVisualRows(textContentItems, viewport) {
    const useViewport = Boolean(viewport && window.pdfjsLib && pdfjsLib.Util);
    const valid = [];

    for (const it of textContentItems) {
      if (!it.str || it.str.trim().length === 0) continue;
      const str = it.str.replace(/\s+/g, " ").trim();
      let x = it.transform[4];
      let y = it.transform[5];
      let fontSize = Math.hypot(it.transform[0], it.transform[1]) || 10;

      if (useViewport) {
        const m = pdfjsLib.Util.transform(viewport.transform, it.transform);
        x = m[4];
        y = m[5];
        fontSize = Math.hypot(m[0], m[1]) || Math.hypot(m[2], m[3]) || 10;
      } else {
        // Sem viewport, inverte Y para manter ordenação consistente topo->baixo
        y = -y;
      }

      valid.push({
        str,
        x,
        y,
        w: Math.abs(it.width || 0),
        fontSize,
      });
    }

    // Ordena do topo (Y menor em viewport) para baixo e esquerda->direita
    valid.sort((a, b) => a.y - b.y || a.x - b.x);

    const rows = [];
    for (const token of valid) {
      const yTol = Math.max(3.2, token.fontSize * 0.35);
      let targetRow = null;
      for (let i = rows.length - 1; i >= Math.max(0, rows.length - 6); i--) {
        if (Math.abs(rows[i].y - token.y) <= yTol) {
          targetRow = rows[i];
          break;
        }
      }
      if (!targetRow) {
        rows.push({ y: token.y, tokens: [token] });
      } else {
        targetRow.tokens.push(token);
      }
    }

    for (const row of rows) {
      row.tokens.sort((a, b) => a.x - b.x);
      row.text = joinTokensSmart(row.tokens);
    }

    return rows;
  }

  /**
   * Extrai o número da nota fiscal a partir das linhas do cabeçalho.
   */
  function extractInvoiceNumber(allRows, filename) {
    const fullText = allRows.slice(0, 90).map((r) => r.text).join("\n");

    const patterns = [
      /DANFE[\s\S]{0,180}?N[º°o\.]?\s*:?\s*0*([\d.]{1,12})/i,
      /NF-?e[\s\S]{0,80}?N[º°o\.]?\s*:?\s*0*([\d.]{1,12})/i,
      /NOTA\s+FISCAL[\s\S]{0,80}?N[º°o\.]?\s*:?\s*0*([\d.]{1,12})/i,
      /EXTRATO\s*N[º°o\.]?\s*:?\s*0*(\d{1,12})/i,
      /\bCOO\s*:?\s*0*(\d{1,9})\b/i,
      /\bN[º°o]\s*:?\s*0*([\d.]{3,12})\b/i,
    ];

    for (const rx of patterns) {
      const match = fullText.match(rx);
      if (match && match[1]) {
        const digits = onlyDigits(match[1]);
        if (digits && digits.length <= 10) {
          return digits.padStart(6, "0");
        }
      }
    }

    const fileMatch = filename.match(/(?:NF|NFE|NOTA)[_\-\s]*(\d{3,10})/i);
    if (fileMatch) return fileMatch[1];

    return "S/N";
  }

  /**
   * Extrai o Valor Total da Nota impresso no cabeçalho da DANFE/Cupom
   * (inclusive quando o rótulo "VALOR TOTAL DA NOTA" quebra em 2 linhas).
   */
  function extractHeaderTotal(allRows) {
    const labelRegexes = [
      /VALOR\s+TOTAL\s+DA\s+NOTA/i,
      /V\.?\s*TOTAL\s+DA\s+NOTA/i,
      /VALOR\s+TOTAL\s+NF-?E/i,
      /TOTAL\s+DA\s+NOTA/i,
      /VALOR\s+A\s+PAGAR/i,
      /VALOR\s+TOTAL\s+R\$\s*:?/i,
      /VALOR\s+TOTAL\s+DOS\s+PRODUTOS/i,
    ];

    const findBestMoneyNearX = (row, labelX) => {
      const moneyMatches = [...row.text.matchAll(MONEY_GLOBAL_RX)];
      if (moneyMatches.length === 0) return null;

      const moneyTokens = row.tokens.filter((t) => SINGLE_MONEY_TOKEN_RX.test(t.str.trim()));
      if (moneyTokens.length > 0) {
        let best = moneyTokens[moneyTokens.length - 1];
        let bestDist = Infinity;
        for (const mt of moneyTokens) {
          const dist = Math.abs(mt.x - labelX);
          if (mt.x >= labelX - 50 && dist < bestDist) {
            best = mt;
            bestDist = dist;
          }
        }
        return parsePtBrNumber(best.str);
      }
      return parsePtBrNumber(moneyMatches[moneyMatches.length - 1][1]);
    };

    for (const rx of labelRegexes) {
      for (let i = 0; i < allRows.length; i++) {
        const row = allRows[i];
        const nextText = i + 1 < allRows.length ? `${row.text} ${allRows[i + 1].text}` : row.text;
        const matchedSameRow = rx.test(row.text);
        const matchedTwoRows = !matchedSameRow && rx.test(nextText) && /VALOR|TOTAL/i.test(row.text);

        if (!matchedSameRow && !matchedTwoRows) continue;

        const labelToken =
          row.tokens.find((t) => rx.test(t.str) || /VALOR|TOTAL/i.test(t.str)) || row.tokens[0];
        const labelX = labelToken ? labelToken.x : 0;

        if (matchedSameRow) {
          const afterText = row.text.split(rx)[1] || "";
          const sameLineMoney = [...afterText.matchAll(MONEY_GLOBAL_RX)];
          if (sameLineMoney.length > 0) {
            return parsePtBrNumber(sameLineMoney[sameLineMoney.length - 1][1]);
          }
        }

        const startLook = matchedTwoRows ? i + 2 : i + 1;
        for (let j = startLook; j <= Math.min(allRows.length - 1, i + 4); j++) {
          const val = findBestMoneyNearX(allRows[j], labelX);
          if (val !== null) return val;
        }
      }
    }

    return null;
  }

  /**
   * Detecta posições X das colunas da tabela de produtos quando o cabeçalho está presente.
   */
  function detectTableColumns(row) {
    const txt = normalizeText(row.text);
    const hasDesc = txt.includes("descri") || txt.includes("produto");
    const hasFiscalOrValue =
      txt.includes("ncm") || txt.includes("cfop") || txt.includes("v. total") || txt.includes("v.total") || txt.includes("valor total");

    if (!hasDesc || !hasFiscalOrValue) return null;

    const cols = {
      ncmX: null,
      cfopX: null,
      qtdX: null,
      vUnitX: null,
      vTotalX: null,
      hasTaxesAfterTotal: false,
    };

    for (const t of row.tokens) {
      const nt = normalizeText(t.str);
      if (nt.includes("ncm")) cols.ncmX = t.x;
      if (nt.includes("cfop")) cols.cfopX = t.x;
      if (nt === "qtd" || nt.includes("quant") || nt === "qtde") cols.qtdX = t.x;
      if (nt.includes("v.unit") || nt.includes("v. unit") || nt.includes("vl.unit") || nt.includes("unitario")) {
        cols.vUnitX = t.x;
      }
      if (nt.includes("v.total") || nt.includes("v. total") || nt.includes("vl.total") || nt.includes("v total") || nt === "total") {
        cols.vTotalX = t.x;
      }
      if (nt.includes("icms") || nt.includes("ipi") || nt.includes("bc ")) {
        if (cols.vTotalX !== null && t.x > cols.vTotalX) {
          cols.hasTaxesAfterTotal = true;
        }
      }
    }

    // Fallback se "V. TOTAL" veio dividido em dois tokens ("V." e "TOTAL")
    if (cols.vTotalX === null) {
      for (let i = 0; i < row.tokens.length; i++) {
        const nt = normalizeText(row.tokens[i].str);
        if (nt === "total" && i > 0) {
          const prev = normalizeText(row.tokens[i - 1].str);
          if (prev.startsWith("v") || prev.startsWith("vl")) {
            cols.vTotalX = row.tokens[i - 1].x;
          }
        }
      }
      if (cols.vTotalX !== null) {
        cols.hasTaxesAfterTotal = row.tokens.some(
          (t) => t.x > cols.vTotalX && /icms|ipi|bc/i.test(t.str)
        );
      }
    }

    return cols;
  }

  function isNoiseOrHeaderLine(text) {
    const nt = normalizeText(text);
    const noisePatterns = [
      "chave de acesso",
      "protocolo de autorizacao",
      "consulta de autenticidade",
      "documento auxiliar da nota fiscal",
      "recebemos de",
      "data de recebimento",
      "identificacao e assinatura",
      "inscricao estadual",
      "natureza da operacao",
      "destinatario / remetente",
      "fatura / duplicata",
      "calculo do imposto",
      "transportador / volumes",
      "dados dos produtos",
      "continuacao dos dados",
    ];
    if (noisePatterns.some((p) => nt.includes(p))) return true;
    if (/^folha\s+\d+\s*\/\s*\d+/i.test(nt)) return true;
    if (/^pagina\s+\d+/i.test(nt)) return true;
    if (/^\d{4}\s+\d{4}\s+\d{4}\s+\d{4}/.test(nt)) return true; // Chave de acesso 44 dígitos
    return false;
  }

  /**
   * Analisa uma única linha visual para extrair item de produto, se aplicável.
   */
  function parseProductRow(row, colMeta) {
    const text = row.text;
    if (!text || text.length < 6 || isNoiseOrHeaderLine(text)) return null;

    // Pula linha de cabeçalho de colunas
    if (detectTableColumns(row)) return null;

    // Captura NCM (8 dígitos ou XXXX.XX.XX)
    const ncmMatch = text.match(/\b(\d{4}\.\d{2}\.\d{2}|\d{8})\b/);
    const ncmDigits = ncmMatch ? onlyDigits(ncmMatch[1]) : "";

    // Captura CFOP (4 dígitos iniciados em 1,2,3,5,6,7)
    // Preferimos o CFOP que aparece próximo ao NCM ou após a descrição
    const cfopMatches = [...text.matchAll(/\b([123567]\d{3})\b/g)];
    let cfopDigits = "";
    if (cfopMatches.length > 0) {
      if (ncmMatch) {
        const afterNcm = cfopMatches.find((m) => m.index > ncmMatch.index);
        cfopDigits = afterNcm ? afterNcm[1] : cfopMatches[cfopMatches.length - 1][1];
      } else if (colMeta && colMeta.cfopX !== null) {
        const cfopTok = row.tokens.find(
          (t) => /^[123567]\d{3}$/.test(t.str.trim()) && Math.abs(t.x - colMeta.cfopX) < 60
        );
        cfopDigits = cfopTok ? cfopTok.str.trim() : cfopMatches[cfopMatches.length - 1][1];
      } else {
        // Evita confundir código inicial do produto de 4 dígitos se houver outro CFOP depois
        cfopDigits =
          cfopMatches.length > 1 ? cfopMatches[cfopMatches.length - 1][1] : cfopMatches[0][1];
      }
    }

    // Valores monetários com 2 casas decimais (formato BR "1.250,50" ou ponto decimal "1380.00" / "6,240.00")
    const moneyMatches = [...text.matchAll(MONEY_GLOBAL_RX)];
    if (moneyMatches.length === 0) return null;

    // Exige pelo menos sinal de ser linha de item (NCM, CFOP ou palavra descritiva + unidade/valor)
    const hasLetters = /[a-zA-ZÀ-ÿ]{2,}/.test(text);
    if (!hasLetters) return null;

    // Determina o Valor Total do Item
    let totalValue = null;
    if (colMeta && colMeta.vTotalX !== null && colMeta.hasTaxesAfterTotal) {
      // Se há colunas de ICMS/IPI após V.TOTAL, usa alinhamento X do cabeçalho
      const moneyTokens = row.tokens.filter((t) => SINGLE_MONEY_TOKEN_RX.test(t.str.trim()));
      let bestTok = null;
      let bestDist = Infinity;
      for (const mt of moneyTokens) {
        const dist = Math.abs(mt.x - colMeta.vTotalX);
        if (dist < bestDist && dist < 55) {
          bestDist = dist;
          bestTok = mt;
        }
      }
      if (bestTok) {
        totalValue = parsePtBrNumber(bestTok.str);
      }
    }

    // Todos os números decimais (2 a 4 casas) da linha para detectar QTD, V.UNIT e V.TOTAL
    const allDecimals = [...text.matchAll(DECIMAL_GLOBAL_RX)].map((m) => parsePtBrNumber(m[1]));

    let quantity = null;
    let unitPrice = null;

    // Se houver 4+ decimais (ex: QTD, V.UNIT, V.TOTAL + colunas de impostos), tenta identificar QTD * V.UNIT = V.TOTAL
    if (totalValue === null && allDecimals.length >= 4) {
      for (let k = 0; k <= allDecimals.length - 3; k++) {
        const q = allDecimals[k];
        const u = allDecimals[k + 1];
        const t = allDecimals[k + 2];
        if (q > 0 && u > 0 && t > 0 && Math.abs(q * u - t) <= Math.max(0.05, t * 0.015)) {
          quantity = q;
          unitPrice = u;
          totalValue = t;
          break;
        }
      }
    }

    // Regra padrão: último valor monetário da linha do produto
    if (totalValue === null) {
      totalValue = parsePtBrNumber(moneyMatches[moneyMatches.length - 1][1]);
    }

    if (quantity === null && allDecimals.length >= 3) {
      // Padrão clássico: QTD, V.UNIT, V.TOTAL
      const totalIdx = allDecimals.lastIndexOf(totalValue);
      if (totalIdx >= 2) {
        quantity = allDecimals[totalIdx - 2];
        unitPrice = allDecimals[totalIdx - 1];
      }
    } else if (quantity === null && allDecimals.length === 2) {
      // Tenta achar quantidade inteira antes do V.UNIT
      const intBefore = text.match(/\b(?:UN|PC|CX|KG|LT|FD|KIT|PCT|PR|RL|M2|M)\s+(\d+(?:,\d+)?)\b/i);
      if (intBefore) {
        quantity = parsePtBrNumber(intBefore[1]);
        unitPrice = allDecimals[0];
      }
    }

    // Extrai descrição limpa do produto
    let cutIndex = text.length;
    if (ncmMatch && ncmMatch.index > 3) {
      cutIndex = Math.min(cutIndex, ncmMatch.index);
    } else if (cfopDigits) {
      const cfopIdx = text.lastIndexOf(cfopDigits);
      if (cfopIdx > 3) cutIndex = Math.min(cutIndex, cfopIdx);
    } else if (moneyMatches.length > 0) {
      // Corta antes da unidade de medida ou do primeiro valor numérico ao fim da linha
      const unitMatch = text.match(/\s+(?:UN|UND|PC|PÇ|CX|KG|G|LT|L|ML|M|M2|M3|FD|KIT|PCT|PR|RL|DZ)\b/i);
      if (unitMatch && unitMatch.index > 3) {
        cutIndex = Math.min(cutIndex, unitMatch.index);
      } else {
        cutIndex = Math.min(cutIndex, moneyMatches[0].index);
      }
    }

    let description = text.slice(0, cutIndex).trim();
    // Remove código de item puramente numérico curto no início (ex: "001 " ou "1 ") se seguido de texto
    description = description.replace(/^\d{1,4}\s+(?=[A-Za-zÀ-ÿ])/, "").trim();
    // Remove separadores e "R$" finais soltos
    description = description.replace(/(?:R\$|[-|/:;])+$/i, "").replace(/[-|/:;]+$/, "").trim();

    if (!description || description.length < 2) return null;

    // Evita capturar linhas de totais/impostos fora ou ao pé da tabela (ex: "BASE CALCULO ICMS", "VALOR TOTAL DA NOTA")
    const descNorm = normalizeText(description);
    if (
      !ncmDigits &&
      !cfopDigits &&
      /^(valor total|total da nota|total dos produtos|subtotal|base\s*(?:de\s*)?calc(?:ulo)?|valor\s*(?:do\s*)?icms|valor\s*(?:do\s*)?ipi|valor\s*(?:do\s*)?frete|valor\s*(?:do\s*)?seguro|desconto|frete|seguro|outras despesas)/.test(
        descNorm
      )
    ) {
      return null;
    }

    return {
      description,
      ncmDigits,
      cfopDigits,
      quantity,
      unitPrice,
      totalValue,
    };
  }

  function mergeVisualRows(rowA, rowB) {
    const tokens = [...rowA.tokens, ...rowB.tokens].sort((a, b) => a.x - b.x);
    return {
      y: rowB.y,
      tokens,
      text: `${rowA.text} ${rowB.text}`.replace(/\s+/g, " ").trim(),
    };
  }

  /**
   * Faz o parsing completo das páginas de um PDF já carregado pelo PDF.js.
   */
  async function parsePdfFile(file, invoiceId) {
    const arrayBuffer = await file.arrayBuffer();
    const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
    const pdf = await loadingTask.promise;

    const allPagesRows = [];
    let totalCharCount = 0;

    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1 });
      const textContent = await page.getTextContent();
      for (const item of textContent.items) {
        if (item.str) totalCharCount += item.str.replace(/\s/g, "").length;
      }
      const rows = buildVisualRows(textContent.items, viewport);
      allPagesRows.push(...rows);
    }

    const debugLines = allPagesRows.slice(0, 180).map((r) => r.text);
    const isScanned = totalCharCount < 25;
    const invoiceNumber = extractInvoiceNumber(allPagesRows, file.name);
    const headerTotal = extractHeaderTotal(allPagesRows);

    if (isScanned) {
      return {
        invoice: {
          id: invoiceId,
          filename: file.name,
          invoiceNumber,
          headerTotal,
          isScanned: true,
          parseError: null,
          pageCount: pdf.numPages,
          totalItems: 0,
          debugLines,
        },
        items: [],
      };
    }

    // Localiza seção "DADOS DOS PRODUTOS / SERVIÇOS"
    const startRx =
      /DADOS\s+DOS?\s+PRODUTOS?(?:\s*[\/E]\s*SERVI[ÇC]OS?)?|PRODUTOS\s*[\/E]\s*SERVI[ÇC]OS|DISCRIMINA[ÇC][ÃA]O\s+DOS?\s+SERVI[ÇC]OS?|ITEM\s+C[ÓO]D|C[ÓO]DIGO\s+DESCRI[ÇC][ÃA]O/i;
    const endRx =
      /^\s*(?:DADOS\s+ADICIONAIS|INFORMA[ÇC][ÕO]ES\s+COMPLEMENTARES|C[ÁA]LCULO\s+DO\s+ISSQN|RESERVADO\s+AO\s+FISCO)\b/i;

    let inProductsSection = false;
    let foundExplicitSection = false;
    let colMeta = null;
    const extractedItems = [];

    const pushExtractedItem = (parsed) => {
      extractedItems.push({
        id: `${invoiceId}_item_${extractedItems.length + 1}`,
        invoiceId,
        filename: file.name,
        invoiceNumber,
        description: parsed.description,
        ncmDigits: parsed.ncmDigits,
        cfopDigits: parsed.cfopDigits,
        quantity: parsed.quantity,
        unitPrice: parsed.unitPrice,
        totalValue: parsed.totalValue,
        manualOverride: null,
        approved: true,
        ruleApproved: true,
        reason: "",
        ruleReason: "",
      });
    };

    const runExtractionPass = (requireSectionHeader) => {
      inProductsSection = !requireSectionHeader;
      colMeta = null;
      extractedItems.length = 0;
      let pendingDescRow = null;

      for (let i = 0; i < allPagesRows.length; i++) {
        const row = allPagesRows[i];

        if (requireSectionHeader && !inProductsSection) {
          if (startRx.test(row.text)) {
            inProductsSection = true;
            foundExplicitSection = true;
          }
          continue;
        }

        if (requireSectionHeader && endRx.test(row.text)) {
          inProductsSection = false;
          pendingDescRow = null;
          continue;
        }

        // Detecta cabeçalho de colunas
        const detectedCols = detectTableColumns(row);
        if (detectedCols) {
          colMeta = detectedCols;
          pendingDescRow = null;
          continue;
        }

        let parsed = parseProductRow(row, colMeta);

        // Recuperação multi-linha 1: linha atual tem valores/NCM/CFOP, mas descrição estava na linha acima
        if (!parsed && pendingDescRow && hasMoneyInText(row.text)) {
          parsed = parseProductRow(mergeVisualRows(pendingDescRow, row), colMeta);
          if (parsed) {
            pendingDescRow = null;
            pushExtractedItem(parsed);
            continue;
          }
        }

        // Recuperação multi-linha 2: linha atual tem descrição+NCM/CFOP (sem valor) e linha seguinte tem os valores
        if (!parsed && i + 1 < allPagesRows.length && !isNoiseOrHeaderLine(row.text)) {
          const nextRow = allPagesRows[i + 1];
          const currHasFiscal = /\b(\d{4}\.\d{2}\.\d{2}|\d{8}|[123567]\d{3})\b/.test(row.text);
          const nextHasMoney = hasMoneyInText(nextRow.text);
          if (currHasFiscal && !hasMoneyInText(row.text) && nextHasMoney && !isNoiseOrHeaderLine(nextRow.text)) {
            parsed = parseProductRow(mergeVisualRows(row, nextRow), colMeta);
            if (parsed) {
              pendingDescRow = null;
              pushExtractedItem(parsed);
              i += 1;
              continue;
            }
          }
        }

        if (parsed) {
          pendingDescRow = null;
          pushExtractedItem(parsed);
          continue;
        }

        if (!isNoiseOrHeaderLine(row.text)) {
          const txt = row.text.trim();
          const hasMoney = hasMoneyInText(txt);
          const hasDigitsOnly = /^[\d.\s-]+$/.test(txt);
          const looksLikeFooter =
            /^(total|subtotal|valor|imposto|tributos|observa|icms|ipi|pis|cofins|base\s*(?:de\s*)?calc|desconto|frete)/i.test(
              normalizeText(txt)
            );

          if (!hasMoney && !hasDigitsOnly && !looksLikeFooter && txt.length >= 3 && /[A-Za-zÀ-ÿ]/.test(txt)) {
            // Guarda como possível descrição pendente para a linha de baixo OU continuação do item anterior
            if (extractedItems.length > 0 && txt.length <= 75 && !pendingDescRow) {
              // Se a próxima linha já tiver valores/NCM, pode ser um novo item quebrado em 2 linhas
              const nextTxt = i + 1 < allPagesRows.length ? allPagesRows[i + 1].text : "";
              const nextLooksLikeValues = hasMoneyInText(nextTxt) && /\b([123567]\d{3}|\d{8})\b/.test(nextTxt);
              if (nextLooksLikeValues) {
                pendingDescRow = row;
              } else {
                const lastItem = extractedItems[extractedItems.length - 1];
                lastItem.description = `${lastItem.description} ${txt}`.replace(/\s+/g, " ").trim();
              }
            } else {
              pendingDescRow = row;
            }
          } else {
            pendingDescRow = null;
          }
        } else {
          pendingDescRow = null;
        }
      }
    };

    runExtractionPass(true);

    // Fallback: se o PDF não trouxe o título "DADOS DOS PRODUTOS / SERVIÇOS", tenta extrair por padrão de linha de item
    if (!foundExplicitSection || extractedItems.length === 0) {
      runExtractionPass(false);
    }

    return {
      invoice: {
        id: invoiceId,
        filename: file.name,
        invoiceNumber,
        headerTotal,
        isScanned: false,
        parseError: null,
        pageCount: pdf.numPages,
        totalItems: extractedItems.length,
        debugLines,
      },
      items: extractedItems,
    };
  }

  /* ==========================================================================
   * Processamento em Lote (Suporte a 180+ PDFs sem travar a UI)
   * ========================================================================== */

  async function processFilesBatch(fileList) {
    const pdfFiles = Array.from(fileList).filter(
      (f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf")
    );

    if (pdfFiles.length === 0) {
      showToast("Nenhum arquivo .PDF válido foi selecionado.", "warn");
      return;
    }

    if (!window.pdfjsLib) {
      showToast("Erro: biblioteca PDF.js não foi carregada. Verifique sua conexão.", "warn");
      return;
    }

    state.isProcessing = true;
    dom.progressWrapper.classList.remove("hidden");
    const total = pdfFiles.length;
    let scannedCount = 0;
    let errorCount = 0;

    for (let i = 0; i < total; i++) {
      const file = pdfFiles[i];
      const pct = Math.round(((i + 1) / total) * 100);
      dom.progressText.textContent = `Lendo nota ${i + 1} de ${total}...`;
      dom.progressPercent.textContent = `${pct}%`;
      dom.progressFill.style.width = `${pct}%`;
      dom.progressFilename.textContent = file.name;

      // Cede controle ao navegador para atualizar a barra de progresso suavemente
      await new Promise((r) => setTimeout(r, 0));

      const invoiceId = `inv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      try {
        const result = await parsePdfFile(file, invoiceId);
        state.invoices.push(result.invoice);
        state.items.push(...result.items);
        if (result.invoice.isScanned) scannedCount++;
      } catch (err) {
        console.error(`Erro ao processar ${file.name}:`, err);
        errorCount++;
        state.invoices.push({
          id: invoiceId,
          filename: file.name,
          invoiceNumber: "ERRO",
          headerTotal: null,
          isScanned: false,
          parseError: err.message || "Falha ao ler PDF",
          pageCount: 0,
          totalItems: 0,
        });
      }
    }

    state.isProcessing = false;
    setTimeout(() => {
      dom.progressWrapper.classList.add("hidden");
    }, 900);

    state.currentPage = 1;
    reevaluateAllItems();
    renderAll();

    if (scannedCount > 0 || errorCount > 0) {
      showToast(
        `${total} PDF(s) processado(s). Atenção: ${scannedCount} escaneado(s), ${errorCount} erro(s).`,
        "warn"
      );
    } else {
      showToast(`${total} PDF(s) processado(s) com sucesso (${state.items.length} itens no total).`, "success");
    }
  }

  /* ==========================================================================
   * Exemplo Prático (Nota Mista)
   * ========================================================================== */

  function loadPracticalExample() {
    const invoiceId = `inv_example_${Date.now()}`;

    // Se nenhuma regra estiver preenchida ainda, preenche regras demonstrativas para validar imediatamente a soma parcial
    if (!hasAnyFilterActive()) {
      state.rules = {
        descAllow: "caneta",
        codeAllow: "96081000, 5102",
        combineMode: "OR",
        blocklist: "borracha, 5556",
      };
      syncRulesToInputs();
      saveRulesToStorage();
    }

    const exampleInvoice = {
      id: invoiceId,
      filename: "NF-000142_Papelaria_Exemplo_Mista.pdf",
      invoiceNumber: "000142",
      headerTotal: 150.0,
      isScanned: false,
      parseError: null,
      pageCount: 1,
      totalItems: 2,
      isExample: true,
    };

    const exampleItems = [
      {
        id: `${invoiceId}_item_1`,
        invoiceId,
        filename: exampleInvoice.filename,
        invoiceNumber: exampleInvoice.invoiceNumber,
        description: "CANETA ESFEROGRAFICA AZUL 1.0MM CX C/ 50",
        ncmDigits: "96081000",
        cfopDigits: "5102",
        quantity: 2,
        unitPrice: 50.0,
        totalValue: 100.0,
        manualOverride: null,
        approved: true,
        ruleApproved: true,
        reason: "",
        ruleReason: "",
      },
      {
        id: `${invoiceId}_item_2`,
        invoiceId,
        filename: exampleInvoice.filename,
        invoiceNumber: exampleInvoice.invoiceNumber,
        description: "BORRACHA ESCOLAR BRANCA MACIA PCT C/ 24",
        ncmDigits: "40169200",
        cfopDigits: "5556",
        quantity: 5,
        unitPrice: 10.0,
        totalValue: 50.0,
        manualOverride: null,
        approved: false,
        ruleApproved: false,
        reason: "",
        ruleReason: "",
      },
    ];

    state.invoices.unshift(exampleInvoice);
    state.items.unshift(...exampleItems);
    state.currentPage = 1;

    reevaluateAllItems();
    renderAll();

    showToast(
      "Exemplo prático (Nota Mista R$ 150,00) carregado: Caneta R$ 100,00 vs. Borracha R$ 50,00.",
      "success"
    );
  }

  /* ==========================================================================
   * Renderização do Dashboard, Alertas, Tabelas e Paginação
   * ========================================================================== */

  function renderKPIs() {
    const totalPdfs = state.invoices.length;
    const scannedPdfs = state.invoices.filter((i) => i.isScanned).length;
    const approvedItems = state.items.filter((i) => i.approved);
    const rejectedItems = state.items.filter((i) => !i.approved);

    const approvedSum = approvedItems.reduce((acc, it) => acc + it.totalValue, 0);
    const rejectedSum = rejectedItems.reduce((acc, it) => acc + it.totalValue, 0);
    const grandSum = approvedSum + rejectedSum;
    const approvedPct = grandSum > 0 ? ((approvedSum / grandSum) * 100).toFixed(1) : "0.0";

    dom.kpiPdfsCount.textContent = totalPdfs.toLocaleString("pt-BR");
    dom.kpiPdfsSub.textContent =
      totalPdfs === 0
        ? "Nenhum arquivo carregado"
        : scannedPdfs > 0
        ? `${scannedPdfs} PDF(s) sem texto selecionável`
        : `${state.items.length} linha(s) de produto lidas`;

    dom.kpiApprovedCount.textContent = approvedItems.length.toLocaleString("pt-BR");
    dom.kpiApprovedSub.textContent =
      approvedItems.length === 1 ? "1 item contabilizado" : `${approvedItems.length} itens contabilizados`;

    dom.kpiRejectedCount.textContent = rejectedItems.length.toLocaleString("pt-BR");
    dom.kpiRejectedSub.textContent =
      rejectedItems.length === 1 ? "1 item ignorado" : `${rejectedItems.length} itens ignorados`;

    dom.kpiApprovedTotal.textContent = formatBRL(approvedSum);
    dom.kpiApprovedPercent.textContent = `${approvedPct.replace(".", ",")}% do valor total extraído`;

    dom.kpiRejectedTotal.textContent = formatBRL(rejectedSum);
    dom.kpiRejectedPercent.textContent =
      grandSum > 0
        ? `${(100 - parseFloat(approvedPct)).toFixed(1).replace(".", ",")}% descartado pelos filtros`
        : "Itens fora do filtro / bloqueados";

    dom.badgeItemsCount.textContent = state.items.length;
    dom.badgeInvoicesCount.textContent = state.invoices.length;

    const manualCount = state.items.filter((i) => i.manualOverride !== null).length;
    dom.manualOverrideCount.textContent = manualCount;
    dom.btnResetManual.classList.toggle("hidden", manualCount === 0);

    dom.btnClearFiles.disabled = totalPdfs === 0;
    dom.btnExportXlsx.disabled = state.invoices.length === 0;
  }

  function renderAlerts() {
    const alerts = [];
    const scanned = state.invoices.filter((i) => i.isScanned);
    const divergent = state.invoices.filter((i) => i.hasDivergence);
    const errored = state.invoices.filter((i) => i.parseError);

    if (scanned.length > 0) {
      const names = scanned.slice(0, 4).map((s) => s.filename).join(", ");
      const extra = scanned.length > 4 ? ` e mais ${scanned.length - 4}` : "";
      alerts.push(`
        <div class="alert-banner alert-danger">
          <span>🔍</span>
          <div>
            <strong>${scanned.length} PDF(s) escaneado(s) detectado(s) (sem texto selecionável):</strong>
            Estes arquivos parecem ser apenas imagem e não possuem texto extraível no navegador: <em>${escapeHtml(names)}${extra}</em>.
          </div>
        </div>
      `);
    }

    if (divergent.length > 0) {
      const details = divergent
        .slice(0, 3)
        .map(
          (d) =>
            `${escapeHtml(d.filename)} (Extraído: ${formatBRL(d.extractedTotal)} vs. Cabeçalho: ${formatBRL(d.headerTotal)})`
        )
        .join(" • ");
      alerts.push(`
        <div class="alert-banner alert-warning">
          <span>⚠️</span>
          <div>
            <strong>Alerta de Validação (sem filtro ativo): ${divergent.length} nota(s) com divergência de soma</strong>
            Confira se alguma linha quebrou diferente no PDF: ${details}.
          </div>
        </div>
      `);
    }

    if (errored.length > 0) {
      alerts.push(`
        <div class="alert-banner alert-danger">
          <span>❌</span>
          <div>
            <strong>${errored.length} arquivo(s) apresentaram erro de leitura:</strong>
            ${errored.slice(0, 3).map((e) => escapeHtml(e.filename)).join(", ")}.
          </div>
        </div>
      `);
    }

    if (alerts.length === 0) {
      dom.alertsContainer.classList.add("hidden");
      dom.alertsContainer.innerHTML = "";
    } else {
      dom.alertsContainer.classList.remove("hidden");
      dom.alertsContainer.innerHTML = alerts.join("");
    }
  }

  function getFilteredItems() {
    const q = normalizeText(state.searchQuery);
    return state.items.filter((item) => {
      if (state.statusFilter === "approved" && !item.approved) return false;
      if (state.statusFilter === "rejected" && item.approved) return false;
      if (!q) return true;
      return (
        normalizeText(item.description).includes(q) ||
        normalizeText(item.filename).includes(q) ||
        normalizeText(item.invoiceNumber).includes(q) ||
        item.ncmDigits.includes(q) ||
        item.cfopDigits.includes(q)
      );
    });
  }

  function getFilteredInvoices() {
    const q = normalizeText(state.searchQuery);
    if (!q) return state.invoices;
    return state.invoices.filter(
      (inv) =>
        normalizeText(inv.filename).includes(q) ||
        normalizeText(inv.invoiceNumber).includes(q)
    );
  }

  function renderTables() {
    const isItemsTab = state.activeTab === "items";
    dom.panelItems.classList.toggle("hidden", !isItemsTab);
    dom.panelInvoices.classList.toggle("hidden", isItemsTab);
    dom.statusFilterGroup.classList.toggle("hidden", !isItemsTab);

    const dataset = isItemsTab ? getFilteredItems() : getFilteredInvoices();
    const totalRows = dataset.length;
    const pageSize = state.pageSize === "all" ? Math.max(1, totalRows) : Number(state.pageSize);
    const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
    if (state.currentPage > totalPages) state.currentPage = totalPages;

    const startIdx = (state.currentPage - 1) * pageSize;
    const endIdx = Math.min(totalRows, startIdx + pageSize);
    const pageSlice = dataset.slice(startIdx, endIdx);

    if (isItemsTab) {
      if (totalRows === 0) {
        dom.itemsTableBody.innerHTML = `
          <tr>
            <td colspan="9" class="empty-state">
              ${
                state.items.length === 0
                  ? 'Importe arquivos PDF acima ou clique em <strong>"Carregar Exemplo Prático (Nota Mista)"</strong> para iniciar.'
                  : "Nenhum item corresponde aos filtros de visualização selecionados."
              }
            </td>
          </tr>
        `;
      } else {
        dom.itemsTableBody.innerHTML = pageSlice
          .map((item) => {
            const qtyText =
              item.quantity !== null
                ? `${formatNumber(item.quantity, 2)} × ${formatBRL(item.unitPrice || 0)}`
                : "—";
            const manualTag =
              item.manualOverride !== null ? '<span class="manual-tag">Manual</span>' : "";
            return `
              <tr class="${item.approved ? "" : "row-rejected"}">
                <td class="col-check">
                  <input
                    type="checkbox"
                    class="item-checkbox"
                    data-item-id="${escapeHtml(item.id)}"
                    ${item.approved ? "checked" : ""}
                    aria-label="Incluir item ${escapeHtml(item.description)}"
                  />
                </td>
                <td>
                  <div class="cell-note">
                    <span class="note-num">NF ${escapeHtml(item.invoiceNumber)}</span>
                    <span class="note-file" title="${escapeHtml(item.filename)}">${escapeHtml(item.filename)}</span>
                  </div>
                </td>
                <td>
                  <div class="desc-main">${escapeHtml(item.description)}</div>
                </td>
                <td class="mono">${escapeHtml(formatNCM(item.ncmDigits))}</td>
                <td class="mono">${escapeHtml(item.cfopDigits || "—")}</td>
                <td class="text-right qty-sub">${qtyText}</td>
                <td class="text-right mono ${item.approved ? "val-approved" : "val-rejected"}">
                  ${formatBRL(item.totalValue)}
                </td>
                <td>
                  <span class="status-badge ${item.approved ? "status-approved" : "status-rejected"}">
                    ${item.approved ? "Aprovado" : "Descartado"}
                  </span>${manualTag}
                </td>
                <td class="reason-text">${escapeHtml(item.reason)}</td>
              </tr>
            `;
          })
          .join("");
      }
    } else {
      if (totalRows === 0) {
        dom.invoicesTableBody.innerHTML = `
          <tr>
            <td colspan="7" class="empty-state">
              ${
                state.invoices.length === 0
                  ? "Nenhuma nota fiscal processada até o momento."
                  : "Nenhuma nota corresponde à busca."
              }
            </td>
          </tr>
        `;
      } else {
        dom.invoicesTableBody.innerHTML = pageSlice
          .map((inv) => {
            const originalVal =
              inv.headerTotal !== null ? inv.headerTotal : inv.extractedTotal;
            let statusHtml = '<span class="status-badge status-ok">OK</span>';
            if (inv.parseError) {
              statusHtml = `<span class="status-badge status-rejected" title="${escapeHtml(inv.parseError)}">❌ Erro de leitura</span>`;
            } else if (inv.isScanned) {
              statusHtml = '<span class="status-badge status-warn">🔍 PDF Escaneado</span>';
            } else if (inv.hasDivergence) {
              statusHtml = `<span class="status-badge status-warn" title="Soma extraída (${formatBRL(inv.extractedTotal)}) difere do cabeçalho (${formatBRL(inv.headerTotal)})">⚠️ Divergência</span>`;
            } else if (inv.totalItems === 0) {
              statusHtml = '<span class="status-badge status-warn">⚠️ 0 itens extraídos</span>';
            }

            return `
              <tr>
                <td>
                  <span class="note-file" style="max-width:300px;display:block;color:var(--text-primary);font-weight:500" title="${escapeHtml(inv.filename)}">
                    ${escapeHtml(inv.filename)}
                  </span>
                </td>
                <td class="mono">${escapeHtml(inv.invoiceNumber)}</td>
                <td class="text-center mono">${inv.approvedCount} / ${inv.totalItems}</td>
                <td class="text-right mono">
                  ${formatBRL(originalVal)}
                  ${inv.headerTotal === null && !inv.isScanned ? '<div class="qty-sub">(soma itens)</div>' : ""}
                </td>
                <td class="text-right mono val-approved">${formatBRL(inv.approvedTotal)}</td>
                <td class="text-right mono val-rejected">${formatBRL(inv.rejectedTotal)}</td>
                <td>
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                    ${statusHtml}
                    ${
                      inv.debugLines && inv.debugLines.length > 0
                        ? `<button type="button" class="btn btn-ghost btn-sm btn-inspect-pdf" data-invoice-id="${escapeHtml(inv.id)}" title="Visualizar linhas de texto extraídas deste PDF">Ver texto</button>`
                        : ""
                    }
                  </div>
                </td>
              </tr>
            `;
          })
          .join("");
      }
    }

    // Paginação
    if (totalRows === 0) {
      dom.paginationBar.classList.add("hidden");
    } else {
      dom.paginationBar.classList.remove("hidden");
      dom.paginationInfo.textContent = `Mostrando ${startIdx + 1}–${endIdx} de ${totalRows} registro(s)`;
      dom.pageNumberText.textContent = `${state.currentPage} / ${totalPages}`;
      dom.btnPrevPage.disabled = state.currentPage <= 1;
      dom.btnNextPage.disabled = state.currentPage >= totalPages;
    }
  }

  function renderAll() {
    renderKPIs();
    renderAlerts();
    renderTables();
  }

  /* ==========================================================================
   * Exportação para Excel (.XLSX com 4 abas via SheetJS)
   * ========================================================================== */

  function applyCurrencyFormat(ws, colIndices, startRow, endRow) {
    for (let r = startRow; r <= endRow; r++) {
      for (const c of colIndices) {
        const addr = XLSX.utils.encode_cell({ r, c });
        if (ws[addr] && (typeof ws[addr].v === "number" || ws[addr].f)) {
          ws[addr].z = "#,##0.00";
        }
      }
    }
  }

  function exportToExcel() {
    if (!window.XLSX) {
      showToast("Erro: biblioteca SheetJS não carregada.", "warn");
      return;
    }
    if (state.invoices.length === 0) {
      showToast("Nenhuma nota para exportar.", "warn");
      return;
    }

    const approvedItems = state.items.filter((i) => i.approved);
    const rejectedItems = state.items.filter((i) => !i.approved);
    const approvedSum = approvedItems.reduce((acc, it) => acc + it.totalValue, 0);
    const rejectedSum = rejectedItems.reduce((acc, it) => acc + it.totalValue, 0);
    const nowStr = new Date().toLocaleString("pt-BR");

    const wb = XLSX.utils.book_new();

    // ABA 1: Resumo Geral
    const summaryData = [
      ["RELATÓRIO DE APURAÇÃO FISCAL ITEM A ITEM (ApuraNF)"],
      ["Data da Apuração", nowStr],
      [],
      ["INDICADORES GERAIS", "VALOR"],
      ["PDFs Processados", state.invoices.length],
      ["PDFs Escaneados (sem texto)", state.invoices.filter((i) => i.isScanned).length],
      ["Total de Itens Analisados", state.items.length],
      ["Itens Aprovados (Qtd.)", approvedItems.length],
      ["Itens Descartados (Qtd.)", rejectedItems.length],
      ["Valor Total Apurado (Apenas Itens Válidos - R$)", Number(approvedSum.toFixed(2))],
      ["Valor Total Descartado (R$)", Number(rejectedSum.toFixed(2))],
      [],
      ["REGRAS DE FILTRO UTILIZADAS", "CONFIGURAÇÃO"],
      ["Descrição / Termos Permitidos", state.rules.descAllow || "(Nenhum — todos permitidos)"],
      ["Códigos Fiscais Permitidos (NCM/CFOP)", state.rules.codeAllow || "(Nenhum — todos permitidos)"],
      [
        "Regra de Combinação",
        state.rules.combineMode === "AND"
          ? "AMBAS as regras (E)"
          : "QUALQUER UMA das regras (OU)",
      ],
      ["Lista de Bloqueio (Exceções)", state.rules.blocklist || "(Nenhuma)"],
    ];
    const wsResumoGeral = XLSX.utils.aoa_to_sheet(summaryData);
    wsResumoGeral["!cols"] = [{ wch: 46 }, { wch: 42 }];
    applyCurrencyFormat(wsResumoGeral, [1], 9, 10);
    XLSX.utils.book_append_sheet(wb, wsResumoGeral, "Resumo Geral");

    // ABA 2: Itens Aprovados (com fórmula =SUM(...) no final — exibida como =SOMA(...) no Excel PT-BR)
    const approvedRows = [
      ["Arquivo", "Nº Nota", "Descrição", "NCM", "CFOP", "Quantidade", "Valor Unitário (R$)", "Valor Total (R$)", "Regra / Motivo"],
      ...approvedItems.map((it) => [
        it.filename,
        it.invoiceNumber,
        it.description,
        formatNCM(it.ncmDigits),
        it.cfopDigits || "",
        it.quantity !== null ? it.quantity : "",
        it.unitPrice !== null ? Number(it.unitPrice.toFixed(2)) : "",
        Number(it.totalValue.toFixed(2)),
        it.reason,
      ]),
    ];

    const approvedLastDataRow = approvedRows.length;
    approvedRows.push([
      "TOTAL APURADO (ITENS VÁLIDOS)",
      "",
      "",
      "",
      "",
      "",
      "",
      approvedItems.length > 0
        ? { t: "n", f: `SUM(H2:H${approvedLastDataRow})` }
        : 0,
      "",
    ]);

    const wsAprovados = XLSX.utils.aoa_to_sheet(approvedRows);
    wsAprovados["!cols"] = [
      { wch: 30 },
      { wch: 12 },
      { wch: 46 },
      { wch: 13 },
      { wch: 9 },
      { wch: 12 },
      { wch: 18 },
      { wch: 18 },
      { wch: 32 },
    ];
    applyCurrencyFormat(wsAprovados, [6, 7], 1, approvedRows.length - 1);
    XLSX.utils.book_append_sheet(wb, wsAprovados, "Itens Aprovados");

    // ABA 3: Resumo por Nota
    const invoiceRows = [
      [
        "Arquivo PDF",
        "Nº Nota",
        "Itens Extraídos",
        "Itens Aprovados",
        "Valor Original da Nota (R$)",
        "Valor Aproveitado (R$)",
        "Valor Descartado (R$)",
        "Validação / Observação",
      ],
      ...state.invoices.map((inv) => {
        const orig = inv.headerTotal !== null ? inv.headerTotal : inv.extractedTotal;
        let obs = "OK";
        if (inv.parseError) obs = `Erro: ${inv.parseError}`;
        else if (inv.isScanned) obs = "PDF Escaneado (imagem sem texto)";
        else if (inv.hasDivergence) obs = "Divergência entre soma dos itens e total da nota";
        else if (inv.totalItems === 0) obs = "Nenhum item extraído";

        return [
          inv.filename,
          inv.invoiceNumber,
          inv.totalItems,
          inv.approvedCount,
          Number((orig || 0).toFixed(2)),
          Number((inv.approvedTotal || 0).toFixed(2)),
          Number((inv.rejectedTotal || 0).toFixed(2)),
          obs,
        ];
      }),
    ];

    const invLastDataRow = invoiceRows.length;
    invoiceRows.push([
      "TOTAIS",
      "",
      { t: "n", f: `SUM(C2:C${invLastDataRow})` },
      { t: "n", f: `SUM(D2:D${invLastDataRow})` },
      { t: "n", f: `SUM(E2:E${invLastDataRow})` },
      { t: "n", f: `SUM(F2:F${invLastDataRow})` },
      { t: "n", f: `SUM(G2:G${invLastDataRow})` },
      "",
    ]);

    const wsNotas = XLSX.utils.aoa_to_sheet(invoiceRows);
    wsNotas["!cols"] = [
      { wch: 32 },
      { wch: 12 },
      { wch: 15 },
      { wch: 15 },
      { wch: 24 },
      { wch: 22 },
      { wch: 22 },
      { wch: 36 },
    ];
    applyCurrencyFormat(wsNotas, [4, 5, 6], 1, invoiceRows.length - 1);
    XLSX.utils.book_append_sheet(wb, wsNotas, "Resumo por Nota");

    // ABA 4: Itens Descartados
    const rejectedRows = [
      ["Arquivo", "Nº Nota", "Descrição", "NCM", "CFOP", "Valor (R$)", "Motivo do Descarte"],
      ...rejectedItems.map((it) => [
        it.filename,
        it.invoiceNumber,
        it.description,
        formatNCM(it.ncmDigits),
        it.cfopDigits || "",
        Number(it.totalValue.toFixed(2)),
        it.reason,
      ]),
    ];

    const rejLastDataRow = rejectedRows.length;
    rejectedRows.push([
      "TOTAL DESCARTADO",
      "",
      "",
      "",
      "",
      rejectedItems.length > 0 ? { t: "n", f: `SUM(F2:F${rejLastDataRow})` } : 0,
      "",
    ]);

    const wsDescartados = XLSX.utils.aoa_to_sheet(rejectedRows);
    wsDescartados["!cols"] = [
      { wch: 30 },
      { wch: 12 },
      { wch: 46 },
      { wch: 13 },
      { wch: 9 },
      { wch: 16 },
      { wch: 34 },
    ];
    applyCurrencyFormat(wsDescartados, [5], 1, rejectedRows.length - 1);
    XLSX.utils.book_append_sheet(wb, wsDescartados, "Itens Descartados");

    const stamp = new Date().toISOString().slice(0, 16).replace("T", "_").replace(":", "");
    XLSX.writeFile(wb, `Apuracao_Fiscal_${stamp}.xlsx`);
    showToast("Planilha Excel (.xlsx) gerada com 4 abas!", "success");
  }

  /* ==========================================================================
   * Eventos e Inicialização
   * ========================================================================== */

  function bindEvents() {
    // Drag & Drop + clique
    dom.dropZone.addEventListener("click", () => {
      if (!state.isProcessing) dom.fileInput.click();
    });

    dom.dropZone.addEventListener("keydown", (e) => {
      if ((e.key === "Enter" || e.key === " ") && !state.isProcessing) {
        e.preventDefault();
        dom.fileInput.click();
      }
    });

    dom.dropZone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dom.dropZone.classList.add("drag-over");
    });

    dom.dropZone.addEventListener("dragleave", () => {
      dom.dropZone.classList.remove("drag-over");
    });

    dom.dropZone.addEventListener("drop", (e) => {
      e.preventDefault();
      dom.dropZone.classList.remove("drag-over");
      if (!state.isProcessing && e.dataTransfer?.files?.length) {
        processFilesBatch(e.dataTransfer.files);
      }
    });

    dom.fileInput.addEventListener("change", (e) => {
      if (e.target.files?.length) {
        processFilesBatch(e.target.files);
        dom.fileInput.value = "";
      }
    });

    // Regras de filtro com salvamento automático e recálculo imediato
    let debounceTimer = null;
    const onRulesChanged = () => {
      state.rules.descAllow = dom.ruleDescAllow.value;
      state.rules.codeAllow = dom.ruleCodeAllow.value;
      state.rules.combineMode = dom.ruleCombineMode.value;
      state.rules.blocklist = dom.ruleBlocklist.value;
      saveRulesToStorage();
      updateRulesSummaryBanner();

      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        state.currentPage = 1;
        reevaluateAllItems();
        renderAll();
      }, 120);
    };

    dom.ruleDescAllow.addEventListener("input", onRulesChanged);
    dom.ruleCodeAllow.addEventListener("input", onRulesChanged);
    dom.ruleBlocklist.addEventListener("input", onRulesChanged);
    dom.ruleCombineMode.addEventListener("change", onRulesChanged);

    dom.btnResetRules.addEventListener("click", () => {
      state.rules = {
        descAllow: "",
        codeAllow: "",
        combineMode: "OR",
        blocklist: "",
      };
      syncRulesToInputs();
      saveRulesToStorage();
      reevaluateAllItems();
      renderAll();
      showToast("Regras de filtro limpas.");
    });

    dom.btnClearFiles.addEventListener("click", () => {
      state.invoices = [];
      state.items = [];
      state.currentPage = 1;
      renderAll();
      showToast("Todas as notas carregadas foram removidas.");
    });

    dom.btnLoadExample.addEventListener("click", loadPracticalExample);
    dom.btnExportXlsx.addEventListener("click", exportToExcel);

    // Abas
    [dom.tabByItem, dom.tabByInvoice].forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeTab = btn.dataset.tab;
        state.currentPage = 1;
        dom.tabByItem.classList.toggle("active", state.activeTab === "items");
        dom.tabByInvoice.classList.toggle("active", state.activeTab === "invoices");
        dom.tabByItem.setAttribute("aria-selected", String(state.activeTab === "items"));
        dom.tabByInvoice.setAttribute("aria-selected", String(state.activeTab === "invoices"));
        renderTables();
      });
    });

    // Busca na tabela
    dom.tableSearch.addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      state.currentPage = 1;
      renderTables();
    });

    // Filtro de status (Todos / Aprovados / Descartados)
    dom.statusFilterGroup.addEventListener("click", (e) => {
      const btn = e.target.closest(".seg-btn");
      if (!btn) return;
      state.statusFilter = btn.dataset.status;
      state.currentPage = 1;
      dom.statusFilterGroup.querySelectorAll(".seg-btn").forEach((b) => {
        b.classList.toggle("active", b === btn);
      });
      renderTables();
    });

    // Checkbox manual na tabela de itens (delegação de eventos)
    dom.itemsTableBody.addEventListener("change", (e) => {
      const cb = e.target.closest(".item-checkbox");
      if (!cb) return;
      const itemId = cb.dataset.itemId;
      const item = state.items.find((it) => it.id === itemId);
      if (!item) return;

      item.manualOverride = cb.checked === item.ruleApproved ? null : cb.checked;
      reevaluateAllItems();
      renderAll();
    });

    dom.btnResetManual.addEventListener("click", () => {
      for (const item of state.items) {
        item.manualOverride = null;
      }
      reevaluateAllItems();
      renderAll();
      showToast("Alterações manuais desfeitas.");
    });

    // Paginação
    dom.pageSizeSelect.addEventListener("change", (e) => {
      state.pageSize = e.target.value;
      state.currentPage = 1;
      renderTables();
    });

    dom.btnPrevPage.addEventListener("click", () => {
      if (state.currentPage > 1) {
        state.currentPage -= 1;
        renderTables();
      }
    });

    dom.btnNextPage.addEventListener("click", () => {
      state.currentPage += 1;
      renderTables();
    });

    // Modal de diagnóstico do texto extraído do PDF
    dom.invoicesTableBody.addEventListener("click", (e) => {
      const btn = e.target.closest(".btn-inspect-pdf");
      if (!btn) return;
      const inv = state.invoices.find((it) => it.id === btn.dataset.invoiceId);
      if (!inv || !inv.debugLines) return;

      dom.debugModalTitle.textContent = `Texto Extraído — ${inv.filename}`;
      dom.debugModalSubtitle.textContent = `NF detectada: ${inv.invoiceNumber} • Total cabeçalho: ${
        inv.headerTotal !== null ? formatBRL(inv.headerTotal) : "não encontrado"
      } • Itens extraídos: ${inv.totalItems}`;
      dom.debugModalContent.textContent = inv.debugLines
        .map((line, idx) => `${String(idx + 1).padStart(3, "0")}: ${line}`)
        .join("\n");
      dom.debugModal.classList.remove("hidden");
    });

    dom.btnCloseDebugModal.addEventListener("click", () => {
      dom.debugModal.classList.add("hidden");
    });

    dom.debugModal.addEventListener("click", (e) => {
      if (e.target === dom.debugModal) {
        dom.debugModal.classList.add("hidden");
      }
    });

    dom.btnCopyDebugText.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(dom.debugModalContent.textContent);
        showToast("Texto extraído copiado para a área de transferência!", "success");
      } catch {
        showToast("Não foi possível copiar automaticamente.", "warn");
      }
    });
  }

  function init() {
    loadRulesFromStorage();
    bindEvents();
    renderAll();
  }

  init();
})();
