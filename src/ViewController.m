#import "ViewController.h"

static NSString *const kKey = @"serverURL";

@implementation ViewController {
    WKWebView *_web;
    UILabel *_log;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = [UIColor whiteColor];

    WKWebViewConfiguration *cfg = [[WKWebViewConfiguration alloc] init];
    // Muestra en pantalla los errores de JavaScript (diagnóstico)
    NSString *js = @"window.onerror=function(m,u,l){window.webkit.messageHandlers.log.postMessage(m+' (línea '+l+')');};";
    [cfg.userContentController addUserScript:[[WKUserScript alloc] initWithSource:js
        injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES]];
    [cfg.userContentController addScriptMessageHandler:self name:@"log"];
    [cfg.userContentController addScriptMessageHandler:self name:@"server"];

    CGRect b = self.view.bounds;
    _web = [[WKWebView alloc] initWithFrame:CGRectMake(0, 20, b.size.width, b.size.height - 20) configuration:cfg];
    _web.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    _web.navigationDelegate = self;
    [self.view addSubview:_web];

    _log = [[UILabel alloc] initWithFrame:CGRectMake(0, b.size.height - 60, b.size.width, 60)];
    _log.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleTopMargin;
    _log.numberOfLines = 3;
    _log.font = [UIFont systemFontOfSize:12];
    _log.textColor = [UIColor whiteColor];
    _log.backgroundColor = [UIColor colorWithWhite:0 alpha:0.75];
    _log.hidden = YES;
    [self.view addSubview:_log];

    UIButton *btn = [UIButton buttonWithType:UIButtonTypeSystem];
    btn.frame = CGRectMake(b.size.width - 50, 20, 44, 44);
    btn.autoresizingMask = UIViewAutoresizingFlexibleLeftMargin;
    [btn setTitle:@"⚙︎" forState:UIControlStateNormal];
    btn.titleLabel.font = [UIFont systemFontOfSize:28];
    [btn addTarget:self action:@selector(settings) forControlEvents:UIControlEventTouchUpInside];
    [self.view addSubview:btn];

    [self load];
}

- (void)load {
    NSString *s = [[NSUserDefaults standardUserDefaults] stringForKey:kKey];
    if (s.length && [s rangeOfString:@"://"].location == NSNotFound) s = [@"http://" stringByAppendingString:s];
    NSURL *url = s.length ? [NSURL URLWithString:s] : nil;
    _log.hidden = YES;
    if (url) {
        [_web loadRequest:[NSURLRequest requestWithURL:url]];
    } else {
        NSString *p = [[NSBundle mainBundle] pathForResource:@"home" ofType:@"html"];
        NSString *h = [NSString stringWithContentsOfFile:p encoding:NSUTF8StringEncoding error:NULL];
        [_web loadHTMLString:h baseURL:nil];
    }
}

- (void)settings {
    UIAlertController *a = [UIAlertController alertControllerWithTitle:@"Dirección"
        message:@"Dirección del puente (vacío = inicio)" preferredStyle:UIAlertControllerStyleAlert];
    [a addTextFieldWithConfigurationHandler:^(UITextField *t) {
        t.text = [[NSUserDefaults standardUserDefaults] stringForKey:kKey];
        t.keyboardType = UIKeyboardTypeURL;
    }];
    __weak UIAlertController *wa = a;
    __weak ViewController *me = self;
    [a addAction:[UIAlertAction actionWithTitle:@"Cargar" style:UIAlertActionStyleDefault handler:^(UIAlertAction *x) {
        [[NSUserDefaults standardUserDefaults] setObject:wa.textFields.firstObject.text forKey:kKey];
        [me load];
    }]];
    [a addAction:[UIAlertAction actionWithTitle:@"Cancelar" style:UIAlertActionStyleCancel handler:nil]];
    [self presentViewController:a animated:YES completion:nil];
}

- (void)show:(NSString *)text {
    _log.text = text;
    _log.hidden = NO;
}

- (void)userContentController:(WKUserContentController *)c didReceiveScriptMessage:(WKScriptMessage *)m {
    if ([m.name isEqualToString:@"server"]) {
        [[NSUserDefaults standardUserDefaults] setObject:m.body forKey:kKey];
        [self load];
        return;
    }
    [self show:[NSString stringWithFormat:@"JS: %@", m.body]];
}

// Sin llamadas: se bloquea cualquier enlace que no sea web
- (void)webView:(WKWebView *)w decidePolicyForNavigationAction:(WKNavigationAction *)n
    decisionHandler:(void (^)(WKNavigationActionPolicy))handler {
    NSString *s = n.request.URL.scheme.lowercaseString;
    BOOL ok = [@[@"http", @"https", @"about", @"blob", @"data"] containsObject:s ?: @""];
    handler(ok ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}

- (void)webView:(WKWebView *)w didFailProvisionalNavigation:(WKNavigation *)n withError:(NSError *)e {
    [self show:e.localizedDescription];
}

- (void)webViewWebContentProcessDidTerminate:(WKWebView *)w {
    [self show:@"La página se cerró por falta de memoria."];
}

@end
