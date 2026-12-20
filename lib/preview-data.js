// Preview never needs database credentials. All examples here are fictional.
export function previewResponse(req, res, route) {
  if (process.env.VERCEL_ENV !== 'preview') return false;

  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' || route === 'sync') {
    if (route !== 'sync') res.setHeader('Allow', 'GET');
    res.status(405).json({error:'Preview does not support writes'});
    return true;
  }

  if (route === 'budget') res.status(200).json({amount:40000,demo:true});
  if (route === 'transactions') res.status(200).json([]);
  if (route === 'bank') res.status(200).json({demo:true,balance:{balance_yen:36300}});
  if (route === 'statements') {
    const month = req.query?.month;
    if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      res.status(400).json({error:'Invalid month'});
      return true;
    }
    const spent_on = month + '-01';
    res.status(200).json({
      demo:true,enabled:true,start_on:spent_on,coverage_days:[],missing_days:[],
      transactions:[
        {id:'preview:1',spent_on,description:'ABC PAYMENT（サンプル）',type:'expense',amount_yen:2400},
        {id:'preview:2',spent_on,description:'XYZ DEBIT（サンプル）',type:'expense',amount_yen:1300},
      ],
    });
  }

  return true;
}
