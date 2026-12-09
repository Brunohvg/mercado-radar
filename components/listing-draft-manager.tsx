"use client";

import { useEffect, useRef, useState } from "react";

export type DraftValues = {
  name: string; barcode: string | null; brand: string; sku: string;
  categoryId: string; categoryName: string; catalogProductId: string | null;
  publicationChannel: "TRADITIONAL" | "CATALOG";
  catalogExactMatchConfirmed: boolean;
  title: string; description: string; confirmedFacts: string;
  missingFacts: string[];
  factsReviewed: boolean;
  packageMeasurementsConfirmed: boolean;
  imageUrls: string[]; stock: number;
  attributes: Record<string, string>;
  costPerUnit: number | null; kitQuantity: number;
  discountPercent: number; operatingCost: number;
  listingType: "CLASSIC" | "PREMIUM";
  logisticType: string; freeShipping: boolean | null;
  weightGrams: number | null; heightCm: number | null;
  widthCm: number | null; lengthCm: number | null;
  suggestedPrice: number | null; profit: number | null; marginPercent: number | null;
};

type DraftSummary = { id: string; status: string; name: string; updatedAt: string };
type PublicationEvidence = {
  permalink?: string | null; message?: string; paused?: boolean; descriptionAdded?: boolean;
  shippingVerified?: boolean; detailsVerified?: boolean; warningFallback?: boolean;
};
type Saved = {
  id: string; data: DraftValues; status: string; mlItemId?: string | null;
  publicationResult?: PublicationEvidence | null;
};

export function ListingDraftManager({
  data, onRestore, onDraftSelected, setAttributes, preparing, onPrepare, publishingEnabled, initialDraftId = "",
}: {
  data: DraftValues;
  initialDraftId?: string;
  onDraftSelected?: (id: string) => void;
  publishingEnabled: boolean;
  preparing: boolean;
  onPrepare: () => void;
  setAttributes: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  onRestore: (data: DraftValues) => void;
}) {
  const [draftId, setDraftId] = useState("");
  const [list, setList] = useState<DraftSummary[]>([]);
  const [title, setTitle] = useState(data.title);
  const [description, setDescription] = useState(data.description);
  const [stock, setStock] = useState("0");
  const [photos, setPhotos] = useState("");
  const [photoFacts, setPhotoFacts] = useState<string[]>([]);
  const [photoReviewStatus, setPhotoReviewStatus] = useState("");
  const [pending, setPending] = useState(Boolean(initialDraftId));
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState("");
  const [issues, setIssues] = useState<string[]>([]);
  const [factsReviewed, setFactsReviewed] = useState(false);
  const [packageMeasurementsConfirmed, setPackageMeasurementsConfirmed] = useState(false);
  const [channel, setChannel] = useState<"TRADITIONAL" | "CATALOG">("TRADITIONAL");
  const [catalogMatchConfirmed, setCatalogMatchConfirmed] = useState(false);
  const attributes = data.attributes;
  const [requiredAttributes, setRequiredAttributes] = useState<Array<{ id: string; name: string; values: Array<{ id: string; name: string }> }>>([]);
  const [categoryStatus, setCategoryStatus] = useState("");
  const [preflight, setPreflight] = useState<"validated" | "warning" | null>(null);
  const [activation, setActivation] = useState<{ price: number; stock: number } | null>(null);
  function verifiedOffer(result: PublicationEvidence | null | undefined, price: number | null, quantity: number) {
    if (!result?.paused || result.shippingVerified !== true || result.descriptionAdded !== true ||
        result.detailsVerified === false || (result.warningFallback && result.detailsVerified !== true) ||
        !price || price <= 0 || !Number.isInteger(quantity) || quantity < 1) return null;
    return { price, stock: quantity };
  }
  const [publishConfirmed, setPublishConfirmed] = useState(false);
  const [publishedId, setPublishedId] = useState("");
  const [publishedLink, setPublishedLink] = useState("");
  const [publicationUncertain, setPublicationUncertain] = useState(false);
  const [publicationResult, setPublicationResult] = useState("");
  const [requiresSave, setRequiresSave] = useState(true);
  const lastInputs = useRef("");
  useEffect(() => {
    const signature = JSON.stringify(data);
    if (lastInputs.current && lastInputs.current !== signature) {
      setRequiresSave(true);
      setPreflight(null);
      setPublishConfirmed(false);
    }
    lastInputs.current = signature;
  }, [data]);

  useEffect(() => { setTitle(data.title); }, [data.title]);
  useEffect(() => { setDescription(data.description); }, [data.description]);
  useEffect(() => {
    setPackageMeasurementsConfirmed(false);
  }, [data.weightGrams, data.heightCm, data.widthCm, data.lengthCm]);
  useEffect(() => {
    if (!data.categoryId) { setRequiredAttributes([]); return; }
    let active = true;
    setCategoryStatus("Consultando ficha técnica do Mercado Livre…");
    fetch("/api/ml/category-attributes?categoryId=" + encodeURIComponent(data.categoryId), { cache: "no-store" })
      .then(async response => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Não foi possível consultar atributos.");
        return result;
      })
      .then(result => { if (active) {
        setRequiredAttributes(result.required ?? []);
        setCategoryStatus((result.required?.length ?? 0) + " atributo(s) exigido(s) pela categoria.");
      } })
      .catch(error => { if (active) {
        setRequiredAttributes([]);
        setCategoryStatus(error instanceof Error ? error.message : "Ficha técnica indisponível.");
      } });
    return () => { active = false; };
  }, [data.categoryId]);

  async function refresh() {
    try {
      const r = await fetch("/api/listing-drafts", { cache: "no-store" });
      if (r.ok) setList((await r.json()).drafts ?? []);
    } catch { /* Status stays visible; retry on next save. */ }
  }
  useEffect(() => { void refresh(); }, []);

  async function restore(id: string) {
    if (!id) return;
    setPending(true);
    setMessage("");
    try {
      const response = await fetch("/api/listing-drafts?id=" + encodeURIComponent(id), { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Rascunho não encontrado.");
      const saved = result.draft as Saved;
      setDraftId(saved.id);
      onDraftSelected?.(saved.id);
      setTitle(saved.data.title);
      setDescription(saved.data.description);
      setStock(String(saved.data.stock));
      setPhotos((saved.data.imageUrls || []).join("\n"));
      setPhotoFacts([]);
      setPhotoReviewStatus("");
      setAttributes(saved.data.attributes ?? {});
      setFactsReviewed(Boolean(saved.data.factsReviewed));
      setPackageMeasurementsConfirmed(Boolean(saved.data.packageMeasurementsConfirmed));
      setChannel(saved.data.publicationChannel === "CATALOG" ? "CATALOG" : "TRADITIONAL");
      setCatalogMatchConfirmed(Boolean(saved.data.catalogExactMatchConfirmed));
      setIssues([]);
      setPreflight(null);
      setRequiresSave(false);
      setPublishConfirmed(false);
      setPublishedId(saved.mlItemId || "");
      setPublishedLink(saved.publicationResult?.permalink || "");
      setPublicationResult(saved.publicationResult?.message || "");
      setPublicationUncertain(saved.status === "PUBLISHING");
      setActivation(verifiedOffer(saved.publicationResult, saved.data.suggestedPrice, saved.data.stock));
      onRestore(saved.data);
      if (!saved.mlItemId && saved.status !== "PUBLISHING") setMessage("Rascunho recuperado. Calcule novamente as tarifas antes de publicar.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Falha ao reabrir rascunho.");
    } finally { setPending(false); }
  }

  const initialRestore = useRef(false);
  useEffect(() => {
    if (!initialDraftId || initialRestore.current) return;
    initialRestore.current = true;
    void restore(initialDraftId);
    // This is the initial URL. The parent keys this editor by draft ID.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDraftId]);

  async function uploadPhotos(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true);
    setMessage("");
    try {
      const existing = photos.split(/[\n,]/).map(s => s.trim()).filter(Boolean);
      if (existing.length + files.length > 12) throw new Error("Use no máximo 12 fotos.");
      const uploaded: string[] = [];
      for (const file of Array.from(files)) {
        const form = new FormData();
        form.set("file", file);
        const response = await fetch("/api/listing-drafts/photos", { method: "POST", body: form });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Falha ao enviar imagem.");
        uploaded.push(result.url);
      }
      setPhotos([...existing, ...uploaded].join("\n"));
      // Read the first uploaded product photo. Image observations are NOT
      // confirmed facts and are never added to an advert without seller review.
      if (uploaded.length) {
        setPhotoReviewStatus("Lendo o rótulo da foto com IA…");
        try {
          const res = await fetch("/api/ai/photo-facts", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ photoUrl: uploaded[0], name: data.name }),
          });
          const analysis = await res.json().catch(() => ({}));
          if (!res.ok) {
            setPhotoReviewStatus("A foto foi salva, mas a leitura por IA não ficou disponível.");
          } else {
            setPhotoFacts(Array.isArray(analysis.visibleFacts) ? analysis.visibleFacts : []);
            setPhotoReviewStatus(
              (Array.isArray(analysis.visibleFacts) && analysis.visibleFacts.length
                ? "A IA identificou possíveis características na imagem. Confira antes de usar. "
                : "Não há características legíveis suficientes na imagem. ") +
              (analysis.caution || ""),
            );
          }
        } catch {
          setPhotoReviewStatus("A foto foi salva; a IA não conseguiu analisar o rótulo.");
        }
      }
      setPreflight(null);
      setRequiresSave(true);
      setMessage(uploaded.length + " foto(s) enviada(s). Salve o rascunho para associá-las ao produto.");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Não foi possível enviar imagens.");
    } finally { setUploading(false); }
  }

  async function save() {
    if (data.name.trim().length < 3 || /^\d{8,14}$/.test(data.name)) {
      setMessage("Informe um nome comercial com pelo menos três caracteres.");
      return;
    }
    const imageUrls = photos.split(/[\n,]/).map(s => s.trim()).filter(Boolean);
    if (imageUrls.some(url => !url.startsWith("https://") && !url.startsWith("/api/listing-drafts/photos/"))) {
      setMessage("Use imagens enviadas ou URLs HTTPS próprias.");
      return;
    }
    setPending(true);
    setMessage("");
    try {
      const response = await fetch("/api/listing-drafts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...(draftId ? { id: draftId } : {}),
          data: {
            ...data, title: title.trim(), description: description.trim(), attributes, factsReviewed,
            packageMeasurementsConfirmed,
            publicationChannel: channel, catalogExactMatchConfirmed: catalogMatchConfirmed,
            stock: Math.max(0, Math.trunc(Number(stock) || 0)),
            imageUrls,
          },
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Não foi possível salvar." +
          (result.details?.length ? " Campos: " + result.details.join(", ") : ""));
      }
      setDraftId(result.draft.id);
      onDraftSelected?.(result.draft.id);
      setIssues(result.issues ?? []);
      setPreflight(null);
      setRequiresSave(false);
      setPublishConfirmed(false);
      setMessage(result.message);
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Falha ao salvar.");
    } finally { setPending(false); }
  }

  async function checkPublication() {
    if (!draftId) return;
    setPending(true);
    setMessage("");
    try {
      const response = await fetch("/api/listing-drafts?id=" + encodeURIComponent(draftId), { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Falha ao consultar o envio.");
      const draft = result.draft as Saved;
      if (draft.mlItemId) {
        setPublishedId(draft.mlItemId);
        setPublishedLink(draft.publicationResult?.permalink || "");
        setPublicationResult(draft.publicationResult?.message || "");
        setActivation(verifiedOffer(draft.publicationResult, draft.data.suggestedPrice, draft.data.stock));
        setPublicationUncertain(false);
      } else if (draft.status !== "PUBLISHING" && draft.status !== "PUBLISHED") {
        setPublicationUncertain(false);
        setMessage("Nenhum envio registrado. Valide o rascunho para continuar.");
      } else {
        setMessage("O envio segue sem confirmação. Confira seus anúncios na conta vendedora.");
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Falha ao consultar o envio.");
    } finally { setPending(false); }
  }

  async function publication(action: "validate" | "publish") {
    if (!draftId) { setMessage("Salve o rascunho primeiro."); return; }
    if (action === "publish" && (!preflight || !publishConfirmed || requiresSave || publicationUncertain)) return;
    if (action === "validate") { setPreflight(null); setPublishConfirmed(false); }
    setPending(true);
    setMessage("");
    let receivedResult = false;
    try {
      const response = await fetch("/api/listing-drafts/publication", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: draftId, action, confirmed: action === "publish" && publishConfirmed,
          ...(action === "publish" && preflight === "warning" ? { acceptMe2PreviewWarning: true } : {}),
        }),
      });
      const result = await response.json();
      receivedResult = true;
      if (!response.ok) {
        if (action === "publish" && (result.publicationUncertain || response.status >= 500 || response.status === 409)) setPublicationUncertain(true);
        const details = Array.isArray(result.causes) && result.causes.length
          ? " " + result.causes.map((c: {message?: string}) => c.message).join("; ")
          : "";
        throw new Error((result.error || "Falha na validação.") + details);
      }
      if (action === "validate") {
        if (result.valid === true) setPreflight("validated");
        else if (result.valid === false && result.preflight === "ME2_WARNING_ONLY") setPreflight("warning");
        else throw new Error("Não foi possível confirmar a pré-validação no Mercado Livre.");
        setMessage(result.message);
      }
      if (action === "publish") {
        setPublishedId(result.mlItemId || "");
        setPublishedLink(result.permalink || "");
        setActivation(verifiedOffer({ ...result, warningFallback: result.warningFallback === true || preflight === "warning" }, data.suggestedPrice, Number(stock)));
        setPublicationResult(result.message || "Anúncio criado. Confira os detalhes no Mercado Livre.");
        setPreflight(null);
      }
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Falha na publicação.");
      if (action === "publish" && !receivedResult) setPublicationUncertain(true);
      setPublishConfirmed(false);
      setPreflight(null);
    } finally { setPending(false); }
  }

  async function activatePublished() {
    if (!activation || !publishedId || pending) return;
    setPending(true);
    setMessage("");
    try {
      const response = await fetch("/api/ml/products/edit", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ mlItemId: publishedId, status: "active", confirm: true,
          expected: { price: activation.price, availableQuantity: activation.stock, status: "paused" },
        }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(result?.error || "O Mercado Livre não confirmou a ativação.");
      }
      setActivation(null);
      setPublicationResult("Anúncio ativado no Mercado Livre.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Não foi possível confirmar a ativação.");
    } finally { setPending(false); }
  }

  return (
    <section className="listing-draft-workspace" aria-label="Salvar e revisar anúncio">
      <div className="listing-draft-workspace__heading">
        <div>
          <h3>Seu anúncio</h3>
        </div>
        {draftId && <button type="button" className="secondary" disabled={pending} onClick={() => {
          setDraftId(""); onDraftSelected?.(""); setStock("0"); setPhotos("");
          setPreflight(null); setPublishConfirmed(false); setRequiresSave(true);
          setPublishedId(""); setPublishedLink(""); setPublicationResult(""); setPublicationUncertain(false);
          setIssues([]); setMessage("Novo rascunho iniciado.");
        }}>Novo</button>}
      </div>
      {list.length > 0 && <label className="field listing-assistant__field">
        <span>Meus rascunhos</span>
        <select value={draftId} disabled={pending} onChange={e => void restore(e.target.value)}>
          <option value="">Novo anúncio — escolher um salvo</option>
          {list.map(row => (
            <option key={row.id} value={row.id}>
              {row.name.slice(0, 56)} · {new Date(row.updatedAt).toLocaleDateString("pt-BR")}
            </option>
          ))}
        </select>
      </label>}
      {preparing && <div className="listing-draft-workspace__attributes">
        <label className="field listing-assistant__field">
          <span>Tipo de anúncio</span>
          <select value={channel} onChange={e => {
            setChannel(e.target.value === "CATALOG" ? "CATALOG" : "TRADITIONAL");
            setCatalogMatchConfirmed(false);
            setRequiresSave(true); setPreflight(null);
          }}>
            <option value="TRADITIONAL">Tradicional — conteúdo próprio</option>
            <option value="CATALOG">Catálogo — ficha compartilhada</option>
          </select>
        </label>
        {channel === "CATALOG" && <>
          <p className="listing-assistant__helper">
            O catálogo exige o mesmo produto, marca, tamanho e apresentação. Encontrar um EAN não garante elegibilidade de publicação.
            O Radar ainda não libera publicação em catálogo; você pode salvar a preferência.
          </p>
          <label className="listing-draft-workspace__confirmation">
            <input type="checkbox" checked={catalogMatchConfirmed}
              disabled={!data.catalogProductId}
              onChange={e => { setCatalogMatchConfirmed(e.target.checked); setRequiresSave(true); setPreflight(null); }} />
            <span>Confirmei que o produto e sua embalagem são idênticos à ficha de catálogo encontrada.</span>
          </label>
        </>}
      </div>}
      <details><summary>Editar título e descrição</summary>
      <label className="field listing-assistant__field">
        <span>Título comercial (editável)</span>
        <input maxLength={120} value={title} onChange={e => { setTitle(e.target.value); setPreflight(null); setRequiresSave(true); }} />
      </label>
      <label className="field listing-assistant__field">
        <span>Descrição verificada</span>
        <textarea rows={7} maxLength={7500} value={description} onChange={e => { setDescription(e.target.value); setPreflight(null); setRequiresSave(true); }}
          placeholder="Gere o texto com IA ou descreva as características comprovadas." />
      </label>
      </details>
      {preparing && <label className="listing-draft-workspace__confirmation">
        <input type="checkbox" checked={packageMeasurementsConfirmed}
          disabled={!data.weightGrams || !data.heightCm || !data.widthCm || !data.lengthCm}
          onChange={e => {
            setPackageMeasurementsConfirmed(e.target.checked);
            setRequiresSave(true); setPreflight(null);
          }} />
        <span>Conferi na embalagem real: {data.weightGrams ?? "—"} g,
          {" "}{data.heightCm ?? "—"} × {data.widthCm ?? "—"} × {data.lengthCm ?? "—"} cm.
          Medidas sugeridas pela IA não são confirmação.</span>
      </label>}
      <label className="field listing-assistant__field">
        <span>Estoque disponível</span>
        <input inputMode="numeric" value={stock} onChange={e => { setStock(e.target.value); setPreflight(null); setRequiresSave(true); }} placeholder="Quantidade" />
      </label>
      <label className="field listing-assistant__field">
        <span>Adicionar fotos reais do produto</span>
        <input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={uploading || pending}
          onChange={e => { void uploadPhotos(e.target.files); e.target.value = ""; }} />
        <small>JPG, PNG ou WebP, até 7 MB por imagem. Armazenadas no seu workspace.</small>
      </label>
      <details><summary>Editar links das fotos</summary><label className="field listing-assistant__field">
        <span>Fotos salvas e links externos (uma por linha)</span>
        <textarea rows={3} value={photos} onChange={e => { setPhotos(e.target.value); setPreflight(null); setRequiresSave(true); }}
          placeholder="/api/listing-drafts/photos/... ou https://seusite.com.br/imagem.jpg" />
      </label></details>
      {photos && <div className="listing-draft-workspace__photos">
        {photos.split(/[\n,]/).map(x => x.trim()).filter(Boolean).slice(0, 12).map((url, i) =>
          <img key={url + i} src={url} alt={"Foto de produto " + (i + 1)} loading="lazy" />
        )}
      </div>}
      {photoReviewStatus && (
        <div className="listing-draft-workspace__attributes" role="status">
          <strong>Leitura inteligente da foto — confirme antes de usar</strong>
          <p className="listing-assistant__helper">{photoReviewStatus}</p>
          {photoFacts.length > 0 && <>
            <ul>{photoFacts.map((fact, i) => <li key={i}>{fact}</li>)}</ul>
            <button type="button" className="secondary" onClick={() => {
              const lines = photoFacts.filter(x => x.trim()).map(x => "• " + x);
              setDescription(current =>
                (current.trim() ? current.trim() + "\n\n" : "") +
                "Informações conferidas na foto pelo vendedor:\n" + lines.join("\n"));
              setPhotoFacts([]);
              setPhotoReviewStatus("Fatos adicionados à descrição após sua confirmação. Confira antes de salvar.");
              setPreflight(null); setRequiresSave(true);
            }}>Conferi a embalagem — usar na descrição</button>
          </>}
        </div>
      )}
      {preparing && data.categoryId && (
        <div className="listing-draft-workspace__attributes">
          <strong>Ficha técnica da categoria</strong>
          <p className="listing-assistant__helper">Preencha características do produto, não preços. Os atributos obrigatórios ficam aqui, sem atrapalhar o fluxo principal.</p>
          <p className="listing-assistant__helper">{categoryStatus || "Consultando requisitos…"}</p>
          {Object.keys(attributes).filter(id => !requiredAttributes.some(attr => attr.id === id)).map(id =>
            <label className="field listing-assistant__field" key={id}>{id}
              <input value={attributes[id]} maxLength={255} onChange={e =>
                setAttributes(current => ({ ...current, [id]: e.target.value }))} />
            </label>)}
          {requiredAttributes.map(attr => (
            <label key={attr.id} className="field listing-assistant__field">
              <span>{attr.name} (obrigatório)</span>
              {attr.values.length > 0 && attr.values.length < 40 ? (
                <select value={attributes[attr.id] ?? ""} onChange={e => { setAttributes(prev => ({ ...prev, [attr.id]: e.target.value })); setPreflight(null); setRequiresSave(true); }}>
                  <option value="">Selecione ou informe abaixo</option>
                  {attr.values.map(v => <option key={v.id || v.name} value={v.name}>{v.name}</option>)}
                </select>
              ) : (
                <input value={attributes[attr.id] ?? ""} maxLength={255} onChange={e => { setAttributes(prev => ({ ...prev, [attr.id]: e.target.value })); setPreflight(null); setRequiresSave(true); }} placeholder="Valor confirmado do produto" />
              )}
            </label>
          ))}
        </div>
      )}
      {data.missingFacts.length > 0 && (
        <div className="listing-draft-workspace__issues">
          <strong>Pontos que a IA não conseguiu confirmar</strong>
          <ul>{data.missingFacts.map(x => <li key={x}>{x}</li>)}</ul>
          <label className="listing-draft-workspace__confirmation">
            <input type="checkbox" checked={factsReviewed} onChange={e => {
              setFactsReviewed(e.target.checked); setRequiresSave(true); setPreflight(null);
            }} />
            <span>Revisei estes pontos e corrigi a descrição sem inventar características.</span>
          </label>
        </div>
      )}
      {message && <p className="listing-draft-workspace__message" role="status">{message}</p>}
      {preparing && issues.length > 0 && (
        <div className="listing-draft-workspace__issues">
          <strong>O que falta para um anúncio completo</strong>
          <ul>{issues.map(x => <li key={x}>{x}</li>)}</ul>
        </div>
      )}
      <button type="button" className="primary listing-assistant__button" disabled={pending || uploading || publicationUncertain || Boolean(publishedId)} onClick={() => void save()}>
        {pending ? "Salvando…" : draftId ? "Salvar alterações do rascunho" : "Salvar rascunho"}
      </button>
      {!preparing && draftId && !publishedId && !publicationUncertain && <button type="button" className="secondary" onClick={onPrepare}>Continuar para publicação</button>}
      {preparing && channel === "TRADITIONAL" && !publishedId && !publicationUncertain && draftId && !requiresSave && (
        <div className="listing-draft-workspace__publication">
          <strong>Etapa final — Mercado Livre</strong>
          <p className="listing-assistant__helper">A pré-validação consulta regras reais do Mercado Livre e verifica novamente tarifas e frete.</p>
          <button type="button" className="secondary listing-assistant__button" onClick={() => void publication("validate")} disabled={pending || uploading}>
            {pending ? "Validando…" : "Validar anúncio na API do Mercado Livre"}
          </button>
          {preflight && publishingEnabled && <>
            {preflight === "warning" && <p className="listing-assistant__helper">
              A pré-validação não foi aprovada: voltou um aviso de ME1. A modalidade ME2 desta oferta é a confirmada.
              O Mercado Livre ainda pode recusar a criação pausada.
            </p>}
            <label className="listing-draft-workspace__confirmation">
              <input type="checkbox" checked={publishConfirmed} onChange={e => setPublishConfirmed(e.target.checked)} />
              <span>{preflight === "warning"
                ? "Entendi o aviso e autorizo o Mercado Livre a tentar criar o anúncio pausado, sem mudar o frete."
                : "Revisei os dados e quero criar o anúncio pausado na minha conta."}</span>
            </label>
            <button type="button" className="primary listing-assistant__button" disabled={!publishConfirmed || pending} onClick={() => void publication("publish")}>
              Criar anúncio pausado no Mercado Livre
            </button>
          </>}
        </div>
      )}
      {publicationUncertain && !publishedId && (
        <div className="listing-draft-workspace__publication" role="status">
          <strong>Envio aguardando confirmação</strong>
          <p className="listing-assistant__helper">Consulte o estado registrado no Radar e confira sua lista de anúncios no Mercado Livre antes de repetir o envio.</p>
          <button type="button" className="secondary listing-assistant__button" disabled={pending} onClick={() => void checkPublication()}>Consultar resultado</button>
          <a href="https://www.mercadolivre.com.br/anuncios/lista" target="_blank" rel="noopener noreferrer">Abrir meus anúncios no Mercado Livre</a>
        </div>
      )}
      {publishedId && <p className="listing-draft-workspace__message" role="status">
        <strong>{publishedId}</strong> · {publicationResult || "Envio registrado. Confira o status no Mercado Livre."}{" "}
        <a href={publishedLink.startsWith("https://") ? publishedLink : "https://www.mercadolivre.com.br/anuncios/lista"} target="_blank" rel="noopener noreferrer">Abrir no Mercado Livre</a>
      </p>}
      {publishedId && activation && <button type="button" className="primary listing-assistant__button" disabled={pending} onClick={() => void activatePublished()}>
        {pending ? "Confirmando no Mercado Livre…" : "Ativar anúncio no Mercado Livre"}
      </button>}
      <p className="listing-assistant__note">
        Salvar não publica no Mercado Livre. Antes da publicação, será preciso validar
        atributos obrigatórios, imagens e regras atuais da categoria.
      </p>
    </section>
  );
}
