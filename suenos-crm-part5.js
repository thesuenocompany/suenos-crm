// PART 5: App Router + Root Component

// ─── VIEW ERROR BOUNDARY ──────────────────────────────────────────────────────
// Catches a render error in one view and shows it (with the real message/stack)
// instead of letting it bubble to window.onerror and blank the whole CRM. Keyed
// by view in the shell so navigating away clears a broken screen.
class ViewErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err, info) { try { console.error('[View error]', err, info && info.componentStack); } catch(_) {} }
  render() {
    if (this.state.err) {
      const e = this.state.err;
      return (
        <div className="p-6 max-w-2xl mx-auto">
          <div className="rounded-2xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 p-5">
            <p className="font-bold text-red-700 dark:text-red-400 mb-1">This screen hit an error</p>
            <p className="text-sm text-red-600 dark:text-red-300 mb-3">The rest of the CRM is fine — head back to the dashboard, and send this message to support so it can be fixed.</p>
            <pre className="text-[11px] bg-white dark:bg-gray-900 border border-red-100 dark:border-red-900/50 rounded-lg p-3 overflow-auto whitespace-pre-wrap text-gray-700 dark:text-gray-300 max-h-64">{String((e && (e.stack || e.message)) || e)}</pre>
            <button onClick={()=>{ this.setState({ err:null }); if (this.props.onReset) this.props.onReset(); }}
              className="mt-3 px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold">Back to dashboard</button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// ─── APP ROUTER ───────────────────────────────────────────────────────────────
// BEGIN PUBLIC DIRECTORY HEALTH CORE: serializable, read-only and safe to fixture-test.
const DIRECTORY_HEALTH_SIZE_LIMIT = 1024 * 1024;
const DIRECTORY_HEALTH_FIELDS = new Set([
  'id','name','type','address','lat','lng','phone','website','logo_url','city','province'
]);
const DIRECTORY_HEALTH_BC = new Set(['bc','b c','british columbia']);
const DIRECTORY_HEALTH_CANADA = new Set([
  ...DIRECTORY_HEALTH_BC,'ab','alberta','mb','manitoba','nb','new brunswick',
  'nl','newfoundland and labrador','ns','nova scotia','nt','northwest territories',
  'nu','nunavut','on','ontario','pe','prince edward island','qc','quebec',
  'sk','saskatchewan','yt','yukon'
]);
const DIRECTORY_HEALTH_RETAIL = /^(?:(?:private|government|provincial|independent) )?(?:liquor (?:store|retailer)|(?:liquor )?retail(?: store)?|grocery(?: store)?|wine store|bottle shop)$/;
const DIRECTORY_HEALTH_HOSPITALITY = /^(?:(?:on (?:premise|premises|trade))|hospitality|(?:sports |cocktail |hotel )?bar|restaurants?|pub|lounge|hotel|nightclub|night club|resort|tavern|bar restaurant|restaurant bar|club|cantina)$/;
const DIRECTORY_HEALTH_MAILING = /^(?:(?:p o|po|post office) )?box (?:no )?#?\d+[a-z]?\b/;
function directoryHealthString(value, max=160) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max) : '';
}
function directoryHealthNormalize(value) {
  return directoryHealthString(value,512).normalize('NFKD').replace(/\p{M}/gu,'')
    .toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
}
function directoryHealthApiLink(value) {
  if (!directoryHealthString(value,512)) return false;
  try {
    const url = new URL(value);
    return ['http:','https:'].includes(url.protocol) && !url.username && !url.password;
  } catch { return false; }
}
function directoryHealthCanView(state) {
  return Boolean(state && state.session && state.user?.role === 'admin' && !state.realUser);
}
function buildDirectoryHealth(raw) {
  if (typeof raw !== 'string' || new TextEncoder().encode(raw).byteLength > DIRECTORY_HEALTH_SIZE_LIMIT) {
    throw new Error('Choose a public stockist snapshot smaller than 1 MB.');
  }
  let payload;
  try { payload=JSON.parse(raw); } catch { throw new Error('The snapshot is not valid JSON.'); }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
      Object.keys(payload).some(key=>!['checkedAt','stores'].includes(key)) ||
      !Array.isArray(payload.stores) || payload.stores.length > 10000 ||
      typeof payload.checkedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(payload.checkedAt) ||
      !Number.isFinite(Date.parse(payload.checkedAt))) {
    throw new Error('Expected the public stockists snapshot format. Do not import a CRM export.');
  }
  const duplicates = new Map(), ids = new Set(), rows=[];
  const summary={publicRows:0,bcRows:0,otherCanada:0,regionReview:0,missingCity:0,typeReview:0,needsReview:0};
  for (const row of payload.stores) {
    if (!row || typeof row !== 'object' || Array.isArray(row) ||
        Object.keys(row).some(key=>!DIRECTORY_HEALTH_FIELDS.has(key)) ||
        !directoryHealthString(row.id) || !directoryHealthString(row.name)) {
      throw new Error('The snapshot contains non-public or malformed fields. No rows were loaded.');
    }
    const id=directoryHealthString(row.id), name=directoryHealthString(row.name);
    if (ids.has(id)) throw new Error('Duplicate record IDs in snapshot. No rows were loaded.');
    ids.add(id);
    const city=directoryHealthString(row.city), region=directoryHealthString(row.province);
    const regionKey=directoryHealthNormalize(region);
    const regionClass=DIRECTORY_HEALTH_BC.has(regionKey) ? 'BC'
      : DIRECTORY_HEALTH_CANADA.has(regionKey) ? 'Other Canada' : 'Other / unclassified';
    const type=directoryHealthNormalize(row.type), address=directoryHealthString(row.address,512);
    const flags=[];
    summary.publicRows++;
    if (regionClass==='BC') summary.bcRows++;
    else if (regionClass==='Other Canada') summary.otherCanada++;
    else if (!region) summary.regionReview++;
    if (!city) { flags.push('City missing: verify storefront municipality'); summary.missingCity++; }
    if (!region) flags.push('Province or state missing: verify storefront region');
    if (!DIRECTORY_HEALTH_RETAIL.test(type) && !DIRECTORY_HEALTH_HOSPITALITY.test(type)) {
      flags.push('Venue type needs review'); summary.typeReview++;
    }
    if (!address) flags.push('Street address missing');
    else if (DIRECTORY_HEALTH_MAILING.test(directoryHealthNormalize(address))) flags.push('Possible mailing address: confirm customer-facing address');
    const latValid=typeof row.lat==='number' && Number.isFinite(row.lat) && Math.abs(row.lat)<=90;
    const lngValid=typeof row.lng==='number' && Number.isFinite(row.lng) && Math.abs(row.lng)<=180;
    if (!latValid || !lngValid) flags.push('Map pin missing or invalid');
    if (!directoryHealthString(row.phone)) flags.push('Storefront phone missing');
    if (directoryHealthString(row.website,512) && !directoryHealthApiLink(row.website)) flags.push('Website link needs review');
    const out={id,name,city,region,regionClass,flags};
    rows.push(out);
    if (city && region && type) {
      const duplicateKey=[directoryHealthNormalize(name),directoryHealthNormalize(city),regionKey,type].join('|');
      if (!duplicates.has(duplicateKey)) duplicates.set(duplicateKey,[]);
      duplicates.get(duplicateKey).push(out);
    }
  }
  for (const candidates of duplicates.values()) {
    if (candidates.length>1) for (const row of candidates) row.flags.push('Possible duplicate: check branches before changing either record');
  }
  const findings=rows.filter(row=>row.flags.length>0)
    .sort((a,b)=>b.flags.length-a.flags.length || a.name.localeCompare(b.name,'en-CA'));
  summary.needsReview=findings.length;
  return {checkedAt:new Date(payload.checkedAt).toISOString(),summary,findings};
}
async function loadDirectoryHealthLive(fetcher=fetch) {
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),7000);
  try {
    const response=await fetcher('https://suenos.ca/api/public-stockists',{
      method:'GET',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal
    });
    if (!response.ok || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('Content-Type')||'') || !response.body) {
      throw new Error('Live directory unavailable');
    }
    const reader=response.body.getReader(), decoder=new TextDecoder('utf-8',{fatal:true});
    let raw='',size=0;
    try {
      for (;;) {
        const {value,done}=await reader.read();
        if (done) break;
        size+=value.byteLength;
        if (size>DIRECTORY_HEALTH_SIZE_LIMIT) { await reader.cancel(); throw new Error('Live directory exceeds the size limit'); }
        raw+=decoder.decode(value,{stream:true});
      }
      raw+=decoder.decode();
    } finally { reader.releaseLock(); }
    return buildDirectoryHealth(raw);
  } finally { clearTimeout(timer); }
}
// END PUBLIC DIRECTORY HEALTH CORE


function PublicDirectoryHealthView() {
  const {state}=useApp();
  const [report,setReport]=React.useState(null);
  const [error,setError]=React.useState('');
  const [busy,setBusy]=React.useState(false);
  const [reportSource,setReportSource]=React.useState('');
  const [scope,setScope]=React.useState('all');
  const [page,setPage]=React.useState(0);
  const h=React.createElement;
  if (!directoryHealthCanView(state)) return null;
  async function onRefresh() {
    setBusy(true); setError(''); setReport(null); setPage(0); setReportSource('');
    try { setReport(await loadDirectoryHealthLive()); setReportSource('Live public directory'); }
    catch { setError('The live public directory could not be loaded. Try again, or open a saved public snapshot.'); }
    finally { setBusy(false); }
  }
  async function onFile(event) {
    const input=event.currentTarget, file=input.files?.[0];
    if (!file) return;
    setBusy(true); setError(''); setReport(null); setPage(0); setReportSource('');
    try {
      if (file.size > DIRECTORY_HEALTH_SIZE_LIMIT) throw new Error('Choose a public stockist snapshot smaller than 1 MB.');
      setReport(buildDirectoryHealth(await file.text()));
      setReportSource('Saved public snapshot');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read this snapshot.');
    } finally { setBusy(false); input.value=''; }
  }
  const all=report?.findings??[];
  const filtered=scope==='all'?all:all.filter(row=>row.regionClass===scope);
  const pageSize=50, maxPage=Math.max(0,Math.ceil(filtered.length/pageSize)-1);
  const visible=filtered.slice(page*pageSize,(page+1)*pageSize);
  const cards=report?[
    ['Public directory rows',report.summary.publicRows],
    ['B.C. by supplied region',report.summary.bcRows],
    ['Flagged for review',report.summary.needsReview],
    ['City missing',report.summary.missingCity],
    ['Venue type review',report.summary.typeReview]
  ]:[];
  return h('div',{className:'space-y-5'},
    h('header',null,
      h('p',{className:'text-xs uppercase tracking-wider text-teal-700 dark:text-teal-300'},'SEO & Discovery'),
      h('h1',{className:'text-2xl font-bold text-gray-900 dark:text-white'},'Public Directory Health'),
      h('p',{className:'text-sm text-gray-700 dark:text-gray-300'},'Review public directory records before proposing CRM corrections. A directory listing is not a stock or sales confirmation.')),
    h('section',{className:'rounded-lg border border-gray-200 dark:border-gray-700 p-4 space-y-3','aria-label':'Snapshot input'},
      h('button',{type:'button',disabled:busy,onClick:onRefresh,className:'block rounded bg-teal-700 px-4 py-2 font-medium text-white disabled:opacity-60'},'Refresh live directory'),
      h('p',{className:'text-sm text-gray-700 dark:text-gray-300'},'You can also open a saved copy of the public stockists JSON. The file stays in this tab. Do not load a CRM export.'),
      h('a',{href:'https://suenos.ca/api/public-stockists',target:'_blank',rel:'noopener noreferrer',className:'inline-block underline text-teal-700 dark:text-teal-300'},'Open public stockists JSON (opens in a new tab)'),
      h('div',null,h('label',{htmlFor:'directory-health-file',className:'block font-medium mb-1'},'Open a saved public stockist snapshot'),
        h('input',{id:'directory-health-file',type:'file',accept:'.json,application/json',disabled:busy,onChange:onFile})),
      h('p',{role:'status','aria-live':'polite',className:'text-sm'},busy?'Reading snapshot…':report?'Snapshot read. No changes made.':'No snapshot loaded.'),
      error && h('p',{role:'alert',className:'text-red-700 dark:text-red-300'},error)),
    report && h('section',{className:'space-y-4','aria-label':'Public directory health findings'},
      h('p',{className:'text-sm text-gray-700 dark:text-gray-300'},reportSource+' retrieved: '+report.checkedAt+' (UTC). This is the feed retrieval time, not a store verification date.'),
      h('dl',{className:'grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5'},...cards.map(([label,value])=>
        h('div',{key:label,className:'border rounded p-3 dark:border-gray-700'},
          h('dt',{className:'text-sm'},label),h('dd',{className:'font-bold text-2xl'},value)))),
      h('label',{className:'block text-sm font-medium'},'Geography ',
        h('select',{value:scope,onChange:e=>{setScope(e.target.value);setPage(0);},className:'ml-2 rounded border p-2 text-gray-900 dark:text-white dark:bg-gray-800'},
          h('option',{value:'all'},'All'),h('option',{value:'BC'},'B.C.'),h('option',{value:'Other Canada'},'Other Canada'),h('option',{value:'Other / unclassified'},'Other / unclassified'))),
      !filtered.length?h('p',{className:'text-sm'},'No field-quality flags in this selection. Inventory was not checked.'):
        h('div',{className:'overflow-x-auto rounded-lg border dark:border-gray-700'},
          h('table',{className:'w-full text-sm text-left'},
            h('caption',{className:'sr-only'},'Public records needing review'),
            h('thead',null,h('tr',null,...['Location','City / region','Review before changing'].map(t=>h('th',{key:t,scope:'col',className:'p-3'},t)))),
            h('tbody',null,...visible.map(row=>
              h('tr',{key:row.id,className:'border-t dark:border-gray-700'},
                h('th',{scope:'row',className:'p-3 align-top'},row.name),
                h('td',{className:'p-3 align-top'},[row.city,row.region].filter(Boolean).join(', ')||'Not supplied'),
                h('td',{className:'p-3 align-top'},h('ul',{className:'list-disc pl-5'},...row.flags.map(flag=>h('li',{key:flag},flag))))))))),
      maxPage>0&&h('nav',{'aria-label':'Finding pages',className:'flex gap-4 items-center'},
        h('button',{type:'button',disabled:page===0,onClick:()=>setPage(page-1),className:'underline disabled:no-underline'},'Previous'),
        h('span',null,'Page '+(page+1)+' of '+(maxPage+1)),
        h('button',{type:'button',disabled:page>=maxPage,onClick:()=>setPage(page+1),className:'underline disabled:no-underline'},'Next')),
      h('p',{className:'text-sm text-gray-700 dark:text-gray-300'},'Review in the existing CRM account workflow only after verifying storefront information. Do not treat a field flag as permission to publish, edit or remove a listing.')));
}

function AppRouter() {
  const { state, dispatch } = useApp();
  const { view, params, user } = state;

  // Guard views by role — redirect instead of showing error
  const adminOnly = ['products','stores','sales-import','targets','users','regions','retail-pricing','cluster-ads','media-desk','weather-ads','ad-creatives','licenses-admin','dashboard-email','manage-promo','manage-promo-categories','promo-orders-admin','promo-reporting','trade-leads','social','email-analytics','volume-report','outreach','public-directory-health'];
  if (adminOnly.includes(view) && user.role !== 'admin') {
    dispatch({ type:'NAV', view:'dashboard' });
    return null;
  }

  switch(view) {
    case 'dashboard':
      if (user.role === 'admin')      return <AdminDashboard />;
      if (user.role === 'ambassador') return <AmbassadorDashboard />;
      return <RepDashboard />;
    case 'accounts':        return <AccountList />;
    case 'account-detail':  return <AccountDetail />;
    case 'new-account':     return <NewAccount />;
    case 'visits':          return <VisitList />;
    case 'new-visit':       return <NewVisit />;
    case 'orders':          return <OrderList />;
    case 'new-order':       return <NewOrder />;
    case 'tasks':           return <TasksView />;
    case 'tastings':        return <TastingsView />;
    case 'calendar':        return <CalendarView />;
    case 'new-tasting':     return <NewTasting />;
    case 'sampling-request': return <SamplingRequestForm />;
    case 'menu-placements': return <MenuPlacementsView />;
    case 'products':        return <ProductsView />;
    case 'stores':          return <StoresView />;
    case 'reports':         return <ReportsView />;
    case 'volume-report':   return <VolumeReportView />;
    case 'outreach':        return <OutreachView />;
    case 'calls':           return <CallsView />;
    case 'map':             return <MapView />;
    case 'users':           return <UsersView />;
    case 'targets':         return <TargetsView />;
    case 'sales-import':    return <SalesImportView />;
    case 'regions':         return <RegionsView />;
    case 'retail-pricing':  return <RetailPricingView />;
    case 'cluster-ads':    return <ClusterAdsView />;
    case 'ad-creatives':   return <AdCreativesView />;
    case 'ad-performance':    return <AdPerformanceView />;
    case 'social':            return <SocialView />;
    case 'media-desk':        return <MediaDeskView />;
    case 'weather-ads':       return <WeatherAdsView />;
    case 'email-analytics':   return <EmailAnalyticsView />;
    case 'trade-leads':       return <TradeLeadsView />;
    case 'web-analytics':     return <WebAnalyticsView />;
    case 'public-directory-health': return <PublicDirectoryHealthView />;
    case 'licenses-admin':    return <LicensesAdminView />;
    case 'licence-prospects': return <LicenseProspectsView />;
    case 'dashboard-email':   return <DashboardEmailView />;
    case 'order-promo':          return <OrderPromoMaterialsView />;
    case 'my-promo-orders':      return <MyPromoOrdersView />;
    case 'manage-promo':         return <ManagePromoMaterialsView />;
    case 'manage-promo-categories': return <PromoCategoriesView />;
    case 'promo-orders-admin':   return <PromoOrdersAdminView />;
    case 'promo-reporting':      return <PromoReportingView />;
    default:                  return <AdminDashboard />;
  }
}

// ─── ROOT APP ─────────────────────────────────────────────────────────────────
function App() {
  const [state, dispatch] = useReducer(reducer, INITIAL_STATE);

  return (
    <AppCtx.Provider value={{ state, dispatch }}>
      <div className={state.darkMode ? 'dark' : ''} style={{height:'100vh',display:'flex',flexDirection:'column'}}>
        <div className={`flex-1 flex flex-col overflow-hidden ${state.darkMode ? 'bg-gray-950 text-white' : 'bg-gray-50 text-gray-900'}`}>
          {!state.user
            ? <LoginScreen />
            : <Layout><AppRouter /></Layout>
          }
          <Toast />
        </div>
      </div>
    </AppCtx.Provider>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(<App />);
