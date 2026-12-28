#import "ViewController.h"
#import "Key.h"
#import <AVFoundation/AVFoundation.h>
#import <MobileCoreServices/MobileCoreServices.h>

@interface ViewController () <UIImagePickerControllerDelegate, UINavigationControllerDelegate>
@end

static NSString *const kURL = @"https://throbbing-frog-6189.brenesomar2.workers.dev/";

@implementation ViewController {
    WKWebView *_web;
    UILabel *_log;
    NSString *_chat;
    AVAudioRecorder *_rec;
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
    [cfg.userContentController addScriptMessageHandler:self name:@"media"];

    CGRect b = self.view.bounds;
    _web = [[WKWebView alloc] initWithFrame:CGRectMake(0, 20, b.size.width, b.size.height - 20) configuration:cfg];
    _web.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    _web.navigationDelegate = self;
    _web.customUserAgent = [@"Mozilla/5.0 (iPad; CPU OS 9_3_5 like Mac OS X) AppleWebKit/601.1.46 (KHTML, like Gecko) Mobile/13G36 Port32:" stringByAppendingString:APP_KEY];
    [self.view addSubview:_web];

    _log = [[UILabel alloc] initWithFrame:CGRectMake(0, b.size.height - 60, b.size.width, 60)];
    _log.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleTopMargin;
    _log.numberOfLines = 3;
    _log.font = [UIFont systemFontOfSize:12];
    _log.textColor = [UIColor whiteColor];
    _log.backgroundColor = [UIColor colorWithWhite:0 alpha:0.75];
    _log.hidden = YES;
    [self.view addSubview:_log];

    [self load];
}

- (void)load {
    _log.hidden = YES;
    [_web loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:kURL]]];
}

- (void)show:(NSString *)text {
    _log.text = text;
    _log.hidden = NO;
}

- (void)userContentController:(WKUserContentController *)c didReceiveScriptMessage:(WKScriptMessage *)m {
    if ([m.name isEqualToString:@"media"]) {
        _chat = m.body[@"id"];
        if ([m.body[@"a"] isEqualToString:@"mic"]) [self mic]; else [self pick];
        return;
    }
    [self show:[NSString stringWithFormat:@"JS: %@", m.body]];
}

- (void)upload:(NSData *)data type:(NSString *)type {
    NSString *chat = [_chat stringByAddingPercentEncodingWithAllowedCharacters:[NSCharacterSet alphanumericCharacterSet]];
    NSString *path = [NSString stringWithFormat:@"/api/upload?type=%@&id=%@", type, chat];
    NSMutableURLRequest *r = [NSMutableURLRequest requestWithURL:[NSURL URLWithString:path relativeToURL:_web.URL]];
    r.HTTPMethod = @"POST";
    r.timeoutInterval = 120;
    [r setValue:@"1" forHTTPHeaderField:@"X-Key"];
    __weak ViewController *me = self;
    [[[NSURLSession sharedSession] uploadTaskWithRequest:r fromData:data completionHandler:^(NSData *d, NSURLResponse *res, NSError *e) {
        NSInteger code = [(NSHTTPURLResponse *)res statusCode];
        dispatch_async(dispatch_get_main_queue(), ^{ [me show:code == 200 ? @"Enviado" : @"No se pudo enviar"]; [me hideSoon]; });
    }] resume];
    [self show:@"Enviando..."];
}

- (void)hideSoon {
    UILabel *l = _log;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{ l.hidden = YES; });
}

- (void)pick {
    UIImagePickerController *p = [[UIImagePickerController alloc] init];
    p.sourceType = UIImagePickerControllerSourceTypePhotoLibrary;
    p.mediaTypes = @[@"public.image", @"public.movie"];
    p.delegate = self;
    p.modalPresentationStyle = UIModalPresentationPopover;
    p.popoverPresentationController.sourceView = self.view;
    p.popoverPresentationController.sourceRect = CGRectMake(320, self.view.bounds.size.height - 50, 1, 1);
    [self presentViewController:p animated:YES completion:nil];
}

- (void)imagePickerController:(UIImagePickerController *)p didFinishPickingMediaWithInfo:(NSDictionary *)info {
    [p dismissViewControllerAnimated:YES completion:nil];
    UIImage *img = info[UIImagePickerControllerOriginalImage];
    if (!img) {
        NSData *video = [NSData dataWithContentsOfURL:info[UIImagePickerControllerMediaURL]];
        if (video) [self upload:video type:@"video"];
        return;
    }
    CGFloat k = MIN(1, 1600 / MAX(img.size.width, img.size.height));
    CGSize s = CGSizeMake(img.size.width * k, img.size.height * k);
    UIGraphicsBeginImageContextWithOptions(s, YES, 1);
    [img drawInRect:CGRectMake(0, 0, s.width, s.height)];
    UIImage *out = UIGraphicsGetImageFromCurrentImageContext();
    UIGraphicsEndImageContext();
    [self upload:UIImageJPEGRepresentation(out, 0.8) type:@"image"];
}

- (void)mic {
    NSURL *file = [NSURL fileURLWithPath:[NSTemporaryDirectory() stringByAppendingPathComponent:@"nota.m4a"]];
    if (_rec) {
        [_rec stop];
        _rec = nil;
        NSData *d = [NSData dataWithContentsOfURL:file];
        if (d) [self upload:d type:@"audio"];
        return;
    }
    [[AVAudioSession sharedInstance] requestRecordPermission:^(BOOL ok) {
        dispatch_async(dispatch_get_main_queue(), ^{
            if (!ok) { [self show:@"Activa el micrófono en Ajustes"]; return; }
            [[AVAudioSession sharedInstance] setCategory:AVAudioSessionCategoryPlayAndRecord error:NULL];
            [[AVAudioSession sharedInstance] setActive:YES error:NULL];
            self->_rec = [[AVAudioRecorder alloc] initWithURL:file
                settings:@{AVFormatIDKey: @(kAudioFormatMPEG4AAC), AVSampleRateKey: @44100, AVNumberOfChannelsKey: @1} error:NULL];
            [self->_rec record];
            [self show:@"Grabando... toca el micrófono otra vez para enviar"];
        });
    }];
}

// Sin llamadas: se bloquea cualquier enlace que no sea web
- (void)webView:(WKWebView *)w decidePolicyForNavigationAction:(WKNavigationAction *)n
    decisionHandler:(void (^)(WKNavigationActionPolicy))handler {
    NSString *s = n.request.URL.scheme.lowercaseString;
    BOOL ok = [@[@"http", @"https", @"about", @"blob", @"data"] containsObject:s ?: @""];
    handler(ok ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}

- (void)webView:(WKWebView *)w didFinishNavigation:(WKNavigation *)n {
    _log.hidden = YES;
    [NSObject cancelPreviousPerformRequestsWithTarget:self selector:@selector(load) object:nil];
}

- (void)webView:(WKWebView *)w didFailProvisionalNavigation:(WKNavigation *)n withError:(NSError *)e {
    if (e.code == NSURLErrorCancelled) return;
    [self show:[NSString stringWithFormat:@"Error %ld en %@", (long)e.code, [e.userInfo[NSURLErrorFailingURLErrorKey] host]]];
    [NSObject cancelPreviousPerformRequestsWithTarget:self selector:@selector(load) object:nil];
    [self performSelector:@selector(load) withObject:nil afterDelay:20];
}

- (void)webViewWebContentProcessDidTerminate:(WKWebView *)w {
    [self show:@"La página se cerró por falta de memoria."];
}

@end
