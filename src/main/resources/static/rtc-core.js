/*
 * Núcleo da tela da Calculadora RTC: leitura de XML (NF-e/NFC-e layout RTC),
 * leitura da planilha modelo (CSV), montagem das requisições e leitura das respostas.
 * Sem dependência de DOM de página: funciona no navegador e no Node (testes).
 */
(function (root) {
  'use strict';

  var VERSAO_ROC = '1.0.0';
  var INICIO_ALIQ_NOMINAIS = '2027-01-01';

  // Código IBGE da UF (2 primeiros dígitos do município) -> sigla
  var UF_POR_CODIGO = {
    11: 'RO', 12: 'AC', 13: 'AM', 14: 'RR', 15: 'PA', 16: 'AP', 17: 'TO',
    21: 'MA', 22: 'PI', 23: 'CE', 24: 'RN', 25: 'PB', 26: 'PE', 27: 'AL', 28: 'SE', 29: 'BA',
    31: 'MG', 32: 'ES', 33: 'RJ', 35: 'SP', 41: 'PR', 42: 'SC', 43: 'RS',
    50: 'MS', 51: 'MT', 52: 'GO', 53: 'DF'
  };

  var COLUNAS_MODELO = [
    'nota', 'data', 'uf', 'municipio_ibge', 'modelo', 'item', 'ncm', 'nbs', 'cst', 'cclasstrib',
    'base_calculo', 'quantidade', 'unidade', 'aliq_cbs', 'aliq_ibs_uf', 'aliq_ibs_mun',
    'is_cst', 'is_cclasstrib', 'is_base_calculo', 'is_quantidade', 'is_unidade',
    'is_aliq_ad_valorem', 'is_aliq_ad_rem', 'reg_cst', 'reg_cclasstrib'
  ];

  // ---------- utilitários ----------

  // Aceita "1.234,56", "1234,56", "1234.56" e números
  function num(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    var s = String(v).trim().replace(/\s/g, '');
    if (s === '') return null;
    if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.');
    var n = Number(s);
    return isFinite(n) ? n : null;
  }

  function txt(v) {
    if (v === null || v === undefined) return null;
    var s = String(v).trim();
    return s === '' ? null : s;
  }

  function soDigitos(v) {
    var s = txt(v);
    return s === null ? null : s.replace(/\D/g, '');
  }

  // Data da planilha -> dhFatoGerador. Aceita AAAA-MM-DD, DD/MM/AAAA ou data-hora ISO.
  function dataParaDh(v) {
    var s = txt(v);
    if (!s) return null;
    var m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (m) return m[3] + '-' + m[2] + '-' + m[1] + 'T12:00:00-03:00';
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s + 'T12:00:00-03:00';
    return s;
  }

  function ufDoMunicipio(cod) {
    var s = soDigitos(cod);
    if (!s || s.length < 2) return null;
    return UF_POR_CODIGO[Number(s.substring(0, 2))] || null;
  }

  function exigeAliquotas(dh) {
    return !!dh && dh.substring(0, 10) >= INICIO_ALIQ_NOMINAIS;
  }

  // ---------- XML ----------

  function filhos(el, nome) {
    var out = [];
    if (!el) return out;
    var lista = el.childNodes || [];
    for (var i = 0; i < lista.length; i++) {
      var n = lista[i];
      if (n.nodeType === 1 && (n.localName || n.nodeName) === nome) out.push(n);
    }
    return out;
  }

  // Caminho de filhos diretos: el > a > b > c
  function caminho(el, partes) {
    var atual = el;
    for (var i = 0; i < partes.length && atual; i++) atual = filhos(atual, partes[i])[0];
    return atual || null;
  }

  function valor(el, partes) {
    var alvo = caminho(el, partes);
    return alvo ? txt(alvo.textContent) : null;
  }

  function todos(doc, nome) {
    return Array.prototype.slice.call(doc.getElementsByTagNameNS('*', nome));
  }

  /**
   * Lê um documento XML (já convertido em DOM) e devolve as notas encontradas.
   * Cada nota: { origem, id, numero, modelo, dhFatoGerador, uf, municipio, itens[], pendentes[] }
   * Itens sem grupo IBSCBS (layout antigo) vão para "pendentes".
   */
  function lerNotasXml(doc, nomeArquivo) {
    var notas = [];
    var infs = todos(doc, 'infNFe');
    if (infs.length === 0) {
      return [{ origem: nomeArquivo, erroLeitura: 'Arquivo sem NF-e/NFC-e (tag infNFe não encontrada). Por enquanto a tela lê apenas NF-e (55) e NFC-e (65).' }];
    }
    infs.forEach(function (inf) {
      var ide = caminho(inf, ['ide']);
      var id = (inf.getAttribute('Id') || '').replace(/^NFe/, '') || null;
      var cMun = valor(ide, ['cMunFG']);
      var dh = valor(ide, ['dhEmi']) || dataParaDh(valor(ide, ['dEmi']));
      var nota = {
        origem: nomeArquivo,
        id: id || (nomeArquivo + '-' + (valor(ide, ['nNF']) || notas.length + 1)),
        numero: valor(ide, ['nNF']),
        modelo: num(valor(ide, ['mod'])),
        dhFatoGerador: dh,
        municipio: num(cMun),
        uf: ufDoMunicipio(cMun) || valor(inf, ['emit', 'enderEmit', 'UF']),
        itens: [],
        pendentes: []
      };

      filhos(inf, 'det').forEach(function (det, idx) {
        var prod = caminho(det, ['prod']);
        var imp = caminho(det, ['imposto']);
        var ibscbs = caminho(imp, ['IBSCBS']);
        var is = caminho(imp, ['IS']);
        var base = {
          numero: num(det.getAttribute('nItem')) || idx + 1,
          ncm: valor(prod, ['NCM']),
          descricao: valor(prod, ['xProd']),
          quantidade: num(valor(prod, ['qCom'])),
          unidade: valor(prod, ['uCom']),
          valorProduto: num(valor(prod, ['vProd']))
        };
        if (!ibscbs || !valor(ibscbs, ['CST'])) {
          nota.pendentes.push(base);
          return;
        }
        var g = caminho(ibscbs, ['gIBSCBS']);
        var item = {
          numero: base.numero,
          ncm: base.ncm,
          descricao: base.descricao,
          cst: valor(ibscbs, ['CST']),
          cClassTrib: valor(ibscbs, ['cClassTrib']),
          baseCalculo: num(valor(g, ['vBC'])),
          quantidade: base.quantidade,
          unidade: base.unidade,
          aliquotas: {
            cbs: num(valor(g, ['gCBS', 'pCBS'])),
            ibsEstadual: num(valor(g, ['gIBSUF', 'pIBSUF'])),
            ibsMunicipal: num(valor(g, ['gIBSMun', 'pIBSMun']))
          },
          declarado: {
            cbs: num(valor(g, ['gCBS', 'vCBS'])),
            ibsUf: num(valor(g, ['gIBSUF', 'vIBSUF'])),
            ibsMun: num(valor(g, ['gIBSMun', 'vIBSMun'])),
            is: is ? num(valor(is, ['vIS'])) : null
          }
        };
        var reg = caminho(g, ['gTribRegular']);
        if (reg && valor(reg, ['CSTReg'])) {
          item.tributacaoRegular = { cst: valor(reg, ['CSTReg']), cClassTrib: valor(reg, ['cClassTribReg']) };
        }
        if (is && valor(is, ['CSTIS'])) {
          item.impostoSeletivo = {
            cst: valor(is, ['CSTIS']),
            cClassTrib: valor(is, ['cClassTribIS']),
            baseCalculo: num(valor(is, ['vBCIS'])),
            quantidade: num(valor(is, ['qTrib'])),
            unidade: valor(is, ['uTrib']),
            impostoInformado: num(valor(is, ['vIS'])),
            adValorem: num(valor(is, ['pIS'])),
            adRem: num(valor(is, ['pISEspec']))
          };
        }
        nota.itens.push(item);
      });
      notas.push(nota);
    });
    return notas;
  }

  // ---------- CSV ----------

  function detectarSeparador(linha) {
    var pv = (linha.match(/;/g) || []).length;
    var v = (linha.match(/,/g) || []).length;
    var t = (linha.match(/\t/g) || []).length;
    if (t > pv && t > v) return '\t';
    return pv >= v ? ';' : ',';
  }

  function parseCsv(texto) {
    texto = String(texto).replace(/^﻿/, '');
    var primeira = texto.split(/\r?\n/)[0] || '';
    var sep = detectarSeparador(primeira);
    var linhas = [], campo = '', linha = [], aspas = false;
    for (var i = 0; i < texto.length; i++) {
      var c = texto[i];
      if (aspas) {
        if (c === '"') {
          if (texto[i + 1] === '"') { campo += '"'; i++; } else aspas = false;
        } else campo += c;
      } else if (c === '"') aspas = true;
      else if (c === sep) { linha.push(campo); campo = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && texto[i + 1] === '\n') i++;
        linha.push(campo); linhas.push(linha); linha = []; campo = '';
      } else campo += c;
    }
    if (campo !== '' || linha.length) { linha.push(campo); linhas.push(linha); }
    return linhas.filter(function (l) { return l.some(function (x) { return String(x).trim() !== ''; }); });
  }

  /**
   * Converte a planilha modelo em notas. Linhas com o mesmo valor em "nota" formam uma operação.
   */
  function lerNotasCsv(texto, nomeArquivo) {
    var linhas = parseCsv(texto);
    if (linhas.length < 2) return [{ origem: nomeArquivo, erroLeitura: 'Planilha vazia.' }];
    var cab = linhas[0].map(function (h) { return String(h).trim().toLowerCase(); });
    var faltando = ['nota', 'data', 'municipio_ibge', 'cst', 'cclasstrib'].filter(function (c) { return cab.indexOf(c) < 0; });
    if (faltando.length) {
      return [{ origem: nomeArquivo, erroLeitura: 'Colunas obrigatórias ausentes: ' + faltando.join(', ') + '. Use a planilha modelo.' }];
    }
    var porNota = {}, ordem = [];
    linhas.slice(1).forEach(function (l, i) {
      var r = {};
      cab.forEach(function (h, j) { r[h] = l[j] !== undefined ? String(l[j]).trim() : ''; });
      var chave = r.nota || ('linha-' + (i + 2));
      if (!porNota[chave]) {
        var mun = soDigitos(r.municipio_ibge);
        porNota[chave] = {
          origem: nomeArquivo,
          id: chave,
          numero: chave,
          modelo: num(r.modelo),
          dhFatoGerador: dataParaDh(r.data),
          municipio: num(mun),
          uf: (txt(r.uf) || ufDoMunicipio(mun) || '').toUpperCase() || null,
          itens: [],
          pendentes: []
        };
        ordem.push(chave);
      }
      var nota = porNota[chave];
      var item = {
        numero: num(r.item) || nota.itens.length + 1,
        ncm: soDigitos(r.ncm),
        nbs: soDigitos(r.nbs),
        cst: soDigitos(r.cst),
        cClassTrib: soDigitos(r.cclasstrib),
        baseCalculo: num(r.base_calculo),
        quantidade: num(r.quantidade),
        unidade: txt(r.unidade),
        aliquotas: { cbs: num(r.aliq_cbs), ibsEstadual: num(r.aliq_ibs_uf), ibsMunicipal: num(r.aliq_ibs_mun) },
        declarado: {}
      };
      // completa zeros à esquerda perdidos pelo Excel
      if (item.cst && item.cst.length < 3) item.cst = ('000' + item.cst).slice(-3);
      if (item.cClassTrib && item.cClassTrib.length < 6) item.cClassTrib = ('000000' + item.cClassTrib).slice(-6);
      if (txt(r.reg_cst)) {
        item.tributacaoRegular = {
          cst: ('000' + soDigitos(r.reg_cst)).slice(-3),
          cClassTrib: ('000000' + soDigitos(r.reg_cclasstrib)).slice(-6)
        };
      }
      if (txt(r.is_cst)) {
        item.impostoSeletivo = {
          cst: ('000' + soDigitos(r.is_cst)).slice(-3),
          cClassTrib: ('000000' + soDigitos(r.is_cclasstrib)).slice(-6),
          baseCalculo: num(r.is_base_calculo),
          quantidade: num(r.is_quantidade),
          unidade: txt(r.is_unidade),
          adValorem: num(r.is_aliq_ad_valorem),
          adRem: num(r.is_aliq_ad_rem)
        };
      }
      nota.itens.push(item);
    });
    return ordem.map(function (k) { return porNota[k]; });
  }

  function csvLinha(valores, sep) {
    sep = sep || ';';
    return valores.map(function (v) {
      if (v === null || v === undefined) return '';
      var s = String(v);
      return (s.indexOf(sep) >= 0 || /["\n\r]/.test(s)) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(sep);
  }

  function br(n) {
    return n === null || n === undefined || n === '' ? '' : String(n).replace('.', ',');
  }

  function planilhaModelo() {
    var linhas = [COLUNAS_MODELO,
      ['NF-1001', '10/03/2027', 'RS', '4314902', '55', '1', '10063021', '', '200', '200003', '100,00', '20', 'KG', '8,8', '0,05', '0,05', '', '', '', '', '', '', ''],
      ['NF-1001', '10/03/2027', 'RS', '4314902', '55', '2', '22030000', '', '000', '000001', '', '12', 'LT', '8,8', '0,05', '0,05', '000', '000001', '150,00', '12', 'LT', '10', ''],
      ['NF-1002', '10/03/2027', 'RS', '4314902', '', '1', '', '122011200', '200', '200028', '1200,00', '', '', '8,8', '0,05', '0,05', '', '', '', '', '', '', '']
    ];
    return '\uFEFF' + linhas.map(function (l) { return csvLinha(completar(l)); }).join('\r\n') + '\r\n';
  }

  function completar(l) {
    l = l.slice();
    while (l.length < COLUNAS_MODELO.length) l.push('');
    return l;
  }

  // Itens sem classificação (layout antigo) -> planilha pré-preenchida para completar
  function planilhaPendentes(notas) {
    var linhas = [COLUNAS_MODELO];
    notas.forEach(function (n) {
      (n.pendentes || []).forEach(function (p) {
        linhas.push([n.numero || n.id, n.dhFatoGerador ? n.dhFatoGerador.substring(0, 10) : '', n.uf, n.municipio,
          n.modelo, p.numero, p.ncm, '', '', '', br(p.valorProduto), br(p.quantidade), p.unidade,
          '', '', '', '', '', '', '', '', '', '']);
      });
    });
    return '\uFEFF' + linhas.map(function (l) { return csvLinha(completar(l)); }).join('\r\n') + '\r\n';
  }

  // ---------- requisição ----------

  function limpar(obj) {
    Object.keys(obj).forEach(function (k) {
      if (obj[k] === null || obj[k] === undefined || obj[k] === '') delete obj[k];
    });
    return obj;
  }

  function montarOperacao(nota) {
    var comAliq = exigeAliquotas(nota.dhFatoGerador);
    var op = limpar({
      id: String(nota.id).replace(/[^\w.-]/g, '').substring(0, 60) || 'operacao',
      versao: VERSAO_ROC,
      dhFatoGerador: nota.dhFatoGerador,
      municipio: nota.municipio,
      uf: nota.uf,
      tpDoc: nota.modelo === 55 || nota.modelo === 65 ? nota.modelo : null
    });
    op.itens = nota.itens.map(function (it) {
      var item = limpar({
        numero: it.numero,
        ncm: it.ncm,
        nbs: it.nbs,
        cst: it.cst,
        cClassTrib: it.cClassTrib,
        baseCalculo: it.baseCalculo,
        quantidade: it.quantidade,
        unidade: it.unidade
      });
      if (it.tributacaoRegular) {
        item.tributacaoRegular = limpar({ cst: it.tributacaoRegular.cst, cClassTrib: it.tributacaoRegular.cClassTrib });
      }
      var a = it.aliquotas || {};
      if (comAliq) {
        item.aliquotasNominais = limpar({ cbs: a.cbs, ibsEstadual: a.ibsEstadual, ibsMunicipal: a.ibsMunicipal });
      }
      if (it.impostoSeletivo) {
        var s = it.impostoSeletivo;
        item.impostoSeletivo = limpar({
          cst: s.cst, cClassTrib: s.cClassTrib, baseCalculo: s.baseCalculo,
          quantidade: s.quantidade, unidade: s.unidade, impostoInformado: s.impostoInformado
        });
        if (comAliq && (s.adValorem !== null && s.adValorem !== undefined || s.adRem !== null && s.adRem !== undefined)) {
          item.aliquotasNominais = item.aliquotasNominais || {};
          item.aliquotasNominais.impostoSeletivo = limpar({ adValorem: s.adValorem, adRem: s.adRem });
        }
      }
      return item;
    });
    return op;
  }

  // Avisos antes de enviar (não bloqueiam; a API faz a validação oficial)
  function avisosNota(nota) {
    var av = [];
    if (!nota.dhFatoGerador) av.push('Data do fato gerador não informada.');
    if (!nota.municipio) av.push('Município (código IBGE) não informado.');
    if (exigeAliquotas(nota.dhFatoGerador)) {
      nota.itens.forEach(function (it) {
        var a = it.aliquotas || {};
        if (a.cbs == null || a.ibsEstadual == null || a.ibsMunicipal == null) {
          av.push('Item ' + it.numero + ': a partir de 2027 as alíquotas de CBS, IBS UF e IBS Município precisam ser informadas.');
        }
      });
    }
    return av;
  }

  // ---------- resposta ----------

  function g(o, partes) {
    var a = o;
    for (var i = 0; i < partes.length; i++) {
      if (a === null || a === undefined) return null;
      a = a[partes[i]];
    }
    return a === undefined ? null : a;
  }

  function aliqEfetiva(grupo, campo) {
    if (!grupo) return null;
    var ef = g(grupo, ['gRed', 'pAliqEfet']);
    return num(ef !== null ? ef : grupo[campo]);
  }

  function dif(calc, decl) {
    if (calc === null || decl === null || decl === undefined) return null;
    return Math.round((calc - decl) * 100) / 100;
  }

  /**
   * Junta a nota com a resposta da observabilidade e devolve linhas prontas para a tabela.
   */
  function linhasResultado(nota, resposta, erroHttp) {
    var linhas = [];
    var objetos = (resposta && resposta.objetos) || [];
    var porNumero = {};
    objetos.forEach(function (o, i) { porNumero[o.nObj !== undefined ? o.nObj : i + 1] = o; });

    nota.itens.forEach(function (it, i) {
      var o = porNumero[it.numero] || objetos[i] || {};
      var ib = g(o, ['tribCalc', 'IBSCBS']);
      var gi = ib && ib.gIBSCBS;
      var isg = g(o, ['tribCalc', 'IS']);
      var cbs = num(g(gi, ['gCBS', 'vCBS']));
      var ibsUf = num(g(gi, ['gIBSUF', 'vIBSUF']));
      var ibsMun = num(g(gi, ['gIBSMun', 'vIBSMun']));
      var vis = num(g(isg, ['vIS']));
      var erros = (o.erros || []).map(function (e) { return (e.code ? e.code + ' – ' : '') + (e.detail || e.title || ''); });
      if (erroHttp) erros.unshift(erroHttp);
      var d = it.declarado || {};
      var difs = [dif(cbs, d.cbs), dif(ibsUf, d.ibsUf), dif(ibsMun, d.ibsMun), dif(vis, d.is)];
      var temDecl = difs.some(function (x) { return x !== null; });
      var diverge = difs.some(function (x) { return x !== null && Math.abs(x) > 0.01; });
      linhas.push({
        nota: nota.numero || nota.id,
        origem: nota.origem,
        item: it.numero,
        codigo: it.ncm || it.nbs || '',
        descricao: it.descricao || '',
        cst: it.cst, cClassTrib: it.cClassTrib,
        estado: erroHttp ? 'ERRO' : (o.estadoItem || 'SEM RESPOSTA'),
        baseCalculo: num(g(gi, ['vBC'])),
        aliqCbs: aliqEfetiva(g(gi, ['gCBS']), 'pCBS'),
        cbs: cbs,
        aliqIbsUf: aliqEfetiva(g(gi, ['gIBSUF']), 'pIBSUF'),
        ibsUf: ibsUf,
        aliqIbsMun: aliqEfetiva(g(gi, ['gIBSMun']), 'pIBSMun'),
        ibsMun: ibsMun,
        is: vis,
        declCbs: d.cbs === undefined ? null : d.cbs,
        declIbsUf: d.ibsUf === undefined ? null : d.ibsUf,
        declIbsMun: d.ibsMun === undefined ? null : d.ibsMun,
        declIs: d.is === undefined ? null : d.is,
        difCbs: difs[0], difIbsUf: difs[1], difIbsMun: difs[2], difIs: difs[3],
        conferencia: !temDecl ? '' : (diverge ? 'DIVERGE' : 'CONFERE'),
        erros: erros.join(' | '),
        memoria: [g(ib, ['memoriaCalculo']), g(isg, ['memoriaCalculo'])].filter(Boolean).join('\n')
      });
    });
    (nota.pendentes || []).forEach(function (p) {
      linhas.push({
        nota: nota.numero || nota.id, origem: nota.origem, item: p.numero, codigo: p.ncm || '',
        descricao: p.descricao || '', cst: '', cClassTrib: '', estado: 'PENDENTE',
        erros: 'Item sem grupo IBS/CBS (layout antigo). Baixe os pendentes como planilha, informe CST e cClassTrib e envie pela aba Planilha.'
      });
    });
    return linhas;
  }

  var COLUNAS_ID = [
    ['nota', 'Nota'], ['origem', 'Arquivo'], ['item', 'Item'], ['codigo', 'NCM/NBS'], ['descricao', 'Descrição'],
    ['cst', 'CST'], ['cClassTrib', 'cClassTrib'], ['estado', 'Situação']
  ];
  var COLUNAS_EXPORT = {
    calcular: COLUNAS_ID.concat([
      ['baseCalculo', 'Base de cálculo'],
      ['aliqCbs', 'Alíq. CBS (%)'], ['cbs', 'CBS'], ['aliqIbsUf', 'Alíq. IBS UF (%)'], ['ibsUf', 'IBS UF'],
      ['aliqIbsMun', 'Alíq. IBS Mun (%)'], ['ibsMun', 'IBS Mun'], ['is', 'Imposto Seletivo'],
      ['erros', 'Erros'], ['memoria', 'Memória de cálculo']
    ]),
    conferir: COLUNAS_ID.concat([
      ['baseCalculo', 'Base de cálculo'],
      ['declCbs', 'CBS na nota'], ['cbs', 'CBS calculada'], ['difCbs', 'Diferença CBS'],
      ['declIbsUf', 'IBS UF na nota'], ['ibsUf', 'IBS UF calculado'], ['difIbsUf', 'Diferença IBS UF'],
      ['declIbsMun', 'IBS Mun na nota'], ['ibsMun', 'IBS Mun calculado'], ['difIbsMun', 'Diferença IBS Mun'],
      ['declIs', 'IS na nota'], ['is', 'IS calculado'], ['difIs', 'Diferença IS'],
      ['conferencia', 'Conferência'], ['erros', 'Erros'], ['memoria', 'Memória de cálculo']
    ])
  };

  function exportarCsv(linhas, modo) {
    var cols = COLUNAS_EXPORT[modo] || COLUNAS_EXPORT.calcular;
    var out = [cols.map(function (c) { return c[1]; })];
    linhas.forEach(function (l) {
      out.push(cols.map(function (c) {
        var v = l[c[0]];
        return typeof v === 'number' ? br(v) : v;
      }));
    });
    return '\uFEFF' + out.map(function (l) { return csvLinha(l); }).join('\r\n') + '\r\n';
  }

  var RTC = {
    num: num, dataParaDh: dataParaDh, ufDoMunicipio: ufDoMunicipio, exigeAliquotas: exigeAliquotas,
    lerNotasXml: lerNotasXml, parseCsv: parseCsv, lerNotasCsv: lerNotasCsv,
    planilhaModelo: planilhaModelo, planilhaPendentes: planilhaPendentes,
    montarOperacao: montarOperacao, avisosNota: avisosNota, linhasResultado: linhasResultado,
    exportarCsv: exportarCsv, UF_POR_CODIGO: UF_POR_CODIGO
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = RTC;
  else root.RTC = RTC;
})(this);
