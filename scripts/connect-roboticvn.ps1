$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework
$root = Split-Path -Parent $PSScriptRoot
$nodePath = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source

$window = [Windows.Markup.XamlReader]::Parse(@'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        Title="Kết nối RoboticVN" Width="500" SizeToContent="Height" ResizeMode="NoResize"
        WindowStartupLocation="CenterScreen" Background="White" FontFamily="Segoe UI"
        FontSize="14" Foreground="#172033" Topmost="True">
  <StackPanel Margin="30,24,30,26">
    <TextBlock Text="THẰNG BÁN XẺNG" Foreground="#B72F08" FontSize="12" FontWeight="Bold"/>
    <TextBlock Text="Kết nối RoboticVN" FontSize="25" FontWeight="SemiBold" Margin="0,4,0,12"/>
    <TextBlock TextWrapping="Wrap" Foreground="#455066" LineHeight="21"
        Text="Khóa được gửi đến api.roboticvn.com để kiểm tra quyền đọc danh mục. Nếu hợp lệ, khóa sẽ được lưu dạng văn bản trong .env.local trên máy này."/>
    <TextBlock Text="Khóa API RoboticVN" FontWeight="SemiBold" Margin="0,20,0,7"/>
    <PasswordBox Name="Secret" AutomationProperties.Name="Khóa API RoboticVN"
        Padding="10,8" FontSize="16" MaxLength="4096" BorderBrush="#8391A8"/>
    <TextBlock Name="Status" TextWrapping="Wrap" MinHeight="44" Foreground="#455066" Margin="0,9,0,12"
        Text="Chỉ dán giá trị khóa, không kèm tên biến."/>
    <StackPanel Orientation="Horizontal" HorizontalAlignment="Right">
      <Button Name="Cancel" Content="Hủy" Width="86" Height="38" Background="White" BorderBrush="#BDC5D1" IsCancel="True"/>
      <Button Name="Save" Content="Kiểm tra và lưu" Width="155" Height="38" Margin="12,0,0,0"
          Foreground="White" Background="#B72F08" BorderThickness="0" FontWeight="SemiBold" IsDefault="True"/>
    </StackPanel>
  </StackPanel>
</Window>
'@)
$secret = $window.FindName('Secret')
$status = $window.FindName('Status')
$save = $window.FindName('Save')
$cancel = $window.FindName('Cancel')
$timer = New-Object Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(150)
$script:worker = $null

function Show-ConnectionResult([int]$code) {
    $timer.Stop()
    if ($script:worker) {
        $script:worker.Dispose()
        $script:worker = $null
    }
    $cancel.IsEnabled = $true
    $secret.Clear()
    if ($code -eq 0) {
        $status.Foreground = '#06724B'
        $status.Text = 'Đã đọc được danh mục và lưu khóa. Vào Nhà cung cấp rồi bấm “Làm mới dữ liệu”.'
        $save.Visibility = 'Collapsed'
        $cancel.Content = 'Đóng'
        $cancel.IsDefault = $true
        [void]$cancel.Focus()
        return
    }
    $secret.IsEnabled = $true
    $save.IsEnabled = $true
    $status.Foreground = '#B42318'
    $status.Text = switch ($code) {
        1 { 'Vui lòng dán đúng giá trị khóa API RoboticVN.' }
        2 { 'RoboticVN từ chối khóa. Hãy kiểm tra lại khóa và quyền đọc danh mục.' }
        3 { 'RoboticVN đang giới hạn số lần gọi. Hãy thử lại sau một phút.' }
        4 { 'Chưa đọc được danh mục RoboticVN. Hãy kiểm tra kết nối rồi thử lại.' }
        default { 'Chưa lưu được khóa. Hãy kiểm tra Node.js và quyền ghi tệp .env.local.' }
    }
    [void]$secret.Focus()
}

$timer.Add_Tick({
    if ($script:worker.HasExited) { Show-ConnectionResult $script:worker.ExitCode }
})
$save.Add_Click({
    if ([string]::IsNullOrWhiteSpace($secret.Password)) { Show-ConnectionResult 1; return }
    $save.IsEnabled = $false
    $cancel.IsEnabled = $false
    $secret.IsEnabled = $false
    $status.Foreground = '#455066'
    $status.Text = 'Đang kiểm tra quyền đọc danh mục…'
    try {
        $start = New-Object System.Diagnostics.ProcessStartInfo
        $start.FileName = $nodePath
        $start.WorkingDirectory = $root
        $start.Arguments = 'scripts/connect-roboticvn.mjs'
        $start.UseShellExecute = $false
        $start.CreateNoWindow = $true
        $start.RedirectStandardInput = $true
        $script:worker = [Diagnostics.Process]::Start($start)
        $script:worker.StandardInput.Write($secret.Password)
        $script:worker.StandardInput.Close()
        $secret.Clear()
        $timer.Start()
    } catch { Show-ConnectionResult 5 }
})
$window.Add_Closing({ param($sender,$eventArgs) $eventArgs.Cancel = $timer.IsEnabled })
$window.Add_ContentRendered({ $window.Topmost = $false; [void]$secret.Focus() })
[void]$window.ShowDialog()
